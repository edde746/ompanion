package core

import (
	"compress/flate"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"sync"
	"time"
	"unicode/utf8"
)

// stream is one running process, local or remote, plain or on a PTY, or one TCP connection.
type stream struct {
	id string
	// machine is the SSH machine the stream runs on; "" or "local" for this device.
	machine string

	// started is closed once the response naming the stream was emitted; output waits for it.
	started chan struct{}

	// order chains stream.write and stream.closeStdin in the order the requests arrived: the core answers requests
	// concurrently, and keystrokes must not overtake each other. flowOrder chains stream.pause and stream.resume the
	// same way, apart, so a write blocked on a full stdin does not hold up a pause. Guarded by Core.mu.
	order, flowOrder chan struct{}

	// binary streams carry base64 in stream.data and stream.write instead of UTF-8 text.
	binary bool

	stdin  io.WriteCloser
	kill   func() error
	resize func(cols, rows int) error // nil when the stream is not a PTY

	// flowMu is held while the stream emits an event, so none is emitted after a pause's response. Guards paused
	// and quiet.
	flowMu sync.Mutex
	// paused is open while the stream is paused; resume closes it.
	paused chan struct{}
	// quiet is set once stream.exit was emitted, or the page that opened the stream went away: nothing more is
	// emitted for it, such as output a copy still delivers.
	quiet bool
}

// silence drops the stream's events from now on and resumes it, so it can end: the page that opened it went away.
func (s *stream) silence() {
	s.flowMu.Lock()
	defer s.flowMu.Unlock()
	s.quiet = true
	if s.paused != nil {
		close(s.paused)
		s.paused = nil
	}
}

// pause stops the stream's events: its outputs wait in Write, so the reads stop, until resume. A quiet stream emits
// nothing more, and no page would resume it: it runs on to its end.
func (s *stream) pause() {
	s.flowMu.Lock()
	defer s.flowMu.Unlock()
	if s.paused == nil && !s.quiet {
		s.paused = make(chan struct{})
	}
}

func (s *stream) resume() {
	s.flowMu.Lock()
	defer s.flowMu.Unlock()
	if s.paused != nil {
		close(s.paused)
		s.paused = nil
	}
}

// whenRunning runs emit holding flowMu, once the stream is not paused.
func (s *stream) whenRunning(emit func()) {
	s.flowMu.Lock()
	defer s.flowMu.Unlock()
	for s.paused != nil {
		paused := s.paused
		s.flowMu.Unlock()
		<-paused
		s.flowMu.Lock()
	}
	emit()
}

// pausedUntil returns a channel closed by the next resume, or nil when the stream is not paused.
func (s *stream) pausedUntil() chan struct{} {
	s.flowMu.Lock()
	defer s.flowMu.Unlock()
	return s.paused
}

// ending is how a stream ended: an exit code (-1 when there is none), the signal that ended it, and why there is no
// code.
type ending struct {
	code   int
	signal string
	err    error
}

// newStream returns a stream with a fresh id; the caller fills in its process and then registers it.
func (c *Core) newStream(binary bool) *stream {
	order, flowOrder := make(chan struct{}), make(chan struct{})
	close(order)
	close(flowOrder)
	return &stream{id: c.newID("s"), started: make(chan struct{}), order: order, flowOrder: flowOrder, binary: binary}
}

// streamEncoding reads the encoding param of a method that starts a stream: false for "utf8" (the default), true for
// "base64".
func streamEncoding(encoding string) (binary bool, err error) {
	switch encoding {
	case "", "utf8":
		return false, nil
	case "base64":
		return true, nil
	default:
		return false, fmt.Errorf("unknown encoding %q: use utf8 or base64", encoding)
	}
}

func (c *Core) register(s *stream) {
	c.mu.Lock()
	c.streams[s.id] = s
	c.mu.Unlock()
}

func (c *Core) stream(id string) (*stream, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	s, ok := c.streams[id]
	if !ok {
		return nil, fmt.Errorf("unknown stream %q", id)
	}
	return s, nil
}

// exit emits a stream's last event, once it is not paused, and then forgets it: a request that crosses the end is
// answered `unknown stream` only after the page has the end (whileOpen in ui/src/core/transport/bridge_link.ts).
func (c *Core) exit(s *stream, end ending) {
	params := map[string]any{"stream": s.id, "code": nil}
	if end.code >= 0 {
		params["code"] = end.code
	}
	if end.signal != "" {
		params["signal"] = end.signal
	}
	if end.err != nil {
		params["error"] = end.err.Error()
	}
	s.whenRunning(func() {
		if !s.quiet {
			s.quiet = true
			c.Event("stream.exit", params)
		}
		c.mu.Lock()
		delete(c.streams, s.id)
		c.mu.Unlock()
	})
}

// resumeStreamsOf resumes the streams that ran on machine, once it is gone: they end, and their stream.exit comes.
func (c *Core) resumeStreamsOf(machine string) {
	c.mu.Lock()
	var gone []*stream
	for _, s := range c.streams {
		if s.machine == machine {
			gone = append(gone, s)
		}
	}
	c.mu.Unlock()
	for _, s := range gone {
		s.resume()
	}
}

// orderedStream decodes an ordered request once, so finding the stream doesn't mean parsing a large write twice.
// It reports whether the request takes a flow turn rather than an input turn.
func (r *request) orderedStream() (flow bool, err error) {
	switch r.Method {
	case "stream.write":
		p, err := decode[struct {
			Stream string `json:"stream"`
			Data   string `json:"data"`
		}](r.Params)
		if err != nil {
			// A malformed data field still waits its turn if the stream id is valid.
			s, _ := decode[streamParams](r.Params)
			r.stream = s.Stream
			return false, err
		}
		r.stream, r.data = p.Stream, p.Data
		r.Params = nil
		return false, nil
	case "stream.closeStdin":
	case "stream.pause", "stream.resume":
		flow = true
	default:
		return false, nil
	}
	p, err := decode[streamParams](r.Params)
	r.stream = p.Stream
	return flow, err
}

// takeTurn reserves the next turn among a stream's input or flow requests. The request runs after wait is closed
// and closes done when it finished.
func (c *Core) takeTurn(id string, flow bool) (wait, done chan struct{}) {
	c.mu.Lock()
	defer c.mu.Unlock()
	s, ok := c.streams[id]
	if !ok {
		return nil, nil
	}
	done = make(chan struct{})
	if flow {
		wait, s.flowOrder = s.flowOrder, done
	} else {
		wait, s.order = s.order, done
	}
	return wait, done
}

type streamParams struct {
	Stream string `json:"stream"`
}

func (c *Core) streamWrite(id, text string) (any, error) {
	s, err := c.stream(id)
	if err != nil {
		return nil, err
	}
	var data []byte
	if s.binary {
		if data, err = base64.StdEncoding.DecodeString(text); err != nil {
			return nil, fmt.Errorf("%s takes base64 data: %w", s.id, err)
		}
	} else {
		data = []byte(text)
	}
	if _, err := s.stdin.Write(data); err != nil {
		return nil, fmt.Errorf("writing to %s: %w", s.id, err)
	}
	return struct{}{}, nil
}

func (c *Core) streamCloseStdin(id string) (any, error) {
	s, err := c.stream(id)
	if err != nil {
		return nil, err
	}
	// Already closed is closed: a local pipe the process's exit closed (os.ErrClosed), or an SSH channel the server
	// closed (io.EOF).
	if err := s.stdin.Close(); err != nil && !errors.Is(err, os.ErrClosed) && !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("closing the stdin of %s: %w", s.id, err)
	}
	return struct{}{}, nil
}

// streamKill kills the stream's process, resuming the stream first: its last output and stream.exit come even
// when the page that paused it is gone.
func (c *Core) streamKill(params json.RawMessage) (any, error) {
	p, err := decode[streamParams](params)
	if err != nil {
		return nil, err
	}
	s, err := c.stream(p.Stream)
	if err != nil {
		return nil, err
	}
	s.resume()
	if err := s.kill(); err != nil {
		return nil, fmt.Errorf("killing %s: %w", s.id, err)
	}
	return struct{}{}, nil
}

// streamFlow runs stream.pause (pause true) or stream.resume.
func (c *Core) streamFlow(id string, pause bool) (any, error) {
	s, err := c.stream(id)
	if err != nil {
		return nil, err
	}
	if pause {
		s.pause()
	} else {
		s.resume()
	}
	return struct{}{}, nil
}

func (c *Core) ptyResize(params json.RawMessage) (any, func(), error) {
	p, err := decode[struct {
		Stream string `json:"stream"`
		Cols   int    `json:"cols"`
		Rows   int    `json:"rows"`
	}](params)
	if err != nil {
		return nil, nil, err
	}
	if p.Cols <= 0 || p.Rows <= 0 {
		return nil, nil, errors.New("pty.resize needs cols > 0 and rows > 0")
	}
	s, err := c.stream(p.Stream)
	if err != nil {
		return nil, nil, err
	}
	if s.resize == nil {
		return nil, nil, fmt.Errorf("%s is not a PTY", s.id)
	}
	if err := s.resize(p.Cols, p.Rows); err != nil {
		return nil, nil, fmt.Errorf("resizing %s: %w", s.id, err)
	}
	return struct{}{}, nil, nil
}

// Output that arrives within coalesceWindow of a stream.data event goes out gathered in the next one, which carries at
// most coalesceMax bytes before it is sent at once: a PTY hands out a flood a few bytes per read, and every event
// costs the page far more than its bytes. The first output after a quiet window goes out at once, so typing echoes
// without delay.
const (
	coalesceWindow = 4 * time.Millisecond
	coalesceMax    = 64 << 10
)

// output turns the bytes of one fd into stream.data events. For a text stream it holds back an unfinished UTF-8
// sequence at the end of what it sends until more bytes complete it. Its first event waits for the stream's response,
// and every event for the stream to resume: a write that has to send then waits, so what copies into it stops reading.
// One goroutine writes to it at a time.
type output struct {
	core *Core
	s    *stream
	fd   string

	// mu guards pending, spare, timer, last and closed.
	mu      sync.Mutex
	pending []byte      // written, not sent yet
	spare   []byte      // the buffer pending swaps with
	timer   *time.Timer // sends pending unless it fills first
	last    time.Time   // when pending was last taken to be sent
	closed  bool        // flush ran: later writes fail

	// sendMu orders sends: pending is taken and emitted holding it. It guards carry.
	sendMu sync.Mutex
	carry  []byte // an unfinished UTF-8 sequence from the previous send
}

func (c *Core) output(s *stream, fd string) *output {
	return &output{core: c, s: s, fd: fd}
}

func (o *output) Write(p []byte) (int, error) {
	<-o.s.started
	if len(p) == 0 {
		return 0, nil
	}
	o.mu.Lock()
	if o.closed {
		o.mu.Unlock()
		return 0, os.ErrClosed
	}
	o.pending = append(o.pending, p...)
	now := len(o.pending) >= coalesceMax
	if !now && o.timer == nil {
		wait := coalesceWindow - time.Since(o.last)
		now = wait <= 0
		if !now {
			o.timer = time.AfterFunc(wait, o.send)
		}
	}
	o.mu.Unlock()
	if now {
		o.send()
	}
	return len(p), nil
}

// send emits what is pending, once the stream is not paused.
func (o *output) send() {
	o.sendMu.Lock()
	defer o.sendMu.Unlock()
	o.mu.Lock()
	if o.timer != nil {
		o.timer.Stop()
		o.timer = nil
	}
	if len(o.pending) == 0 {
		o.mu.Unlock()
		return
	}
	chunk := o.pending
	o.pending, o.spare = o.spare[:0], nil
	o.last = time.Now()
	o.mu.Unlock()
	o.s.whenRunning(func() {
		switch {
		case o.s.quiet:
		case o.s.binary:
			o.data(chunk) // encoding/json encodes []byte directly as base64.
		default:
			text := chunk
			if len(o.carry) > 0 {
				o.carry = append(o.carry, chunk...)
				text = o.carry
			}
			end := completeUTF8(text)
			if end > 0 {
				o.data(streamText(text[:end]))
			}
			o.carry = append(o.carry[:0], text[end:]...)
		}
	})
	o.mu.Lock()
	o.spare = chunk
	o.mu.Unlock()
}

// flush sends what is pending, then emits a held-back sequence that never completed (it becomes U+FFFD). Writes after
// it fail.
func (o *output) flush() {
	o.mu.Lock()
	o.closed = true
	o.mu.Unlock()
	o.send()
	o.sendMu.Lock()
	defer o.sendMu.Unlock()
	o.s.whenRunning(func() {
		if len(o.carry) > 0 && !o.s.quiet {
			o.data(streamText(o.carry))
			o.carry = nil
		}
	})
}

// streamText lets encoding/json quote a chunk as text without first copying it into a string.
// Emission is synchronous: the chunk isn't reused until the encoder has consumed it.
type streamText []byte

func (text streamText) MarshalText() ([]byte, error) { return text, nil }

type streamData struct {
	Data   any    `json:"data"` // streamText for text, []byte for binary
	FD     string `json:"fd"`
	Stream string `json:"stream"`
}

func (o *output) data(data any) {
	o.core.Event("stream.data", streamData{data, o.fd, o.s.id})
}

// inflater is the stdout of a stream started with `inflate`: its command writes raw deflate (RFC 1951), flushed after
// every write, and what it inflates goes to out. The follow script compresses a run's log this way, 5 to 10 times on
// the JSON lines omp streams. A command that ends after a sync flush, without a final block, ends cleanly. One whose
// output does not inflate is stopped with fail, so it does not run on with nobody reading it.
type inflater struct {
	in   *io.PipeWriter
	done chan struct{}
	err  error // set before done closes
}

func newInflater(out io.Writer, fail func()) *inflater {
	read, write := io.Pipe()
	f := &inflater{in: write, done: make(chan struct{})}
	go func() {
		defer close(f.done)
		_, err := io.Copy(out, flate.NewReader(read))
		if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
			f.err = fmt.Errorf("inflating the output: %w", err)
			fail()
		}
		// What follows a final block or an error is dropped, so writes into in never block.
		_, _ = io.Copy(io.Discard, read)
	}()
	return f
}

func (f *inflater) Write(p []byte) (int, error) {
	return f.in.Write(p)
}

// close ends the input and waits until what it inflated was handed to out.
func (f *inflater) close() error {
	f.in.Close()
	<-f.done
	return f.err
}

// completeUTF8 returns the length of b without a trailing UTF-8 sequence that more bytes could still complete.
// Invalid bytes count as complete: JSON encoding turns them into U+FFFD.
func completeUTF8(b []byte) int {
	for i := len(b) - 1; i >= 0 && i > len(b)-utf8.UTFMax; i-- {
		switch {
		case b[i] < utf8.RuneSelf:
			return len(b)
		case utf8.RuneStart(b[i]):
			if utf8.FullRune(b[i:]) {
				return len(b)
			}
			return i
		}
	}
	return len(b)
}
