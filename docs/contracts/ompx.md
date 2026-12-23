# ompx: app ↔ companion protocol

The companion is a TypeScript extension (`companion/`) loaded into every rpc process with
`omp --mode rpc-ui -e <companion.js>`. It registers the slash command `ompx`, which carries the calls below,
`goal`, `guided-goal` and `loop` (see "Slash commands: goal, guided-goal, loop"), and the `html_render` tool
(below). The commands and tool use the ordinary omp RPC channel of that process (`docs/research/omp-surface.md`).

Verified on omp 18.3.1 (2026-09-25): `ctx.ui.output` is a function that writes any object as a
frame; `ctx.ui.pendingRequests` is a `Map`; a companion request answered with `extension_ui_response`
resolves with the whole response frame; the main session is
`pi.pi.AgentRegistry.global().get(pi.pi.MAIN_AGENT_ID).session`; `agentPauseGate` imports from
`@oh-my-pi/pi-agent-core`; `ompx` is listed by `get_available_commands` with `source: "extension"`.

## Agent pages: html_render

The companion registers the tool `html_render` with label `Page`, `loadMode: "essential"` and `approval: "read"`;
it is not an `ompx` verb. Its parameters are `title` (1–200 characters) and `html` (1–100,000 characters), in that
order. The tool trims the title and rejects one that is blank.

The tool rejects viewport-height units (`vh`, `svh`, `lvh`, `dvh`) in CSS style elements and attributes. It inlines
absolute local image paths in quoted attributes and CSS `url(...)` as data URLs; relative and remote URLs are left
alone. Supported image extensions are PNG, JPEG, GIF, WebP, AVIF, SVG, BMP and ICO; the file's bytes must match the
type. Each image is limited to 5 MiB and a page with inlined images to 10 MiB. Invalid or unreadable images, pages
over the limit and viewport-height units fail the tool call with an error.

On success, the result's `details` is `{title, html?}`; `html` is present only when an image was inlined. The app
shows `details.html ?? args.html` in the transcript's sandboxed page frame. The result text tells the model that the
page is shown above its reply and not to describe what the page already says. Code: `companion/src/html-render.ts`.

## Calls (app → companion)

```json
{"id":"<rpcId>","type":"prompt","message":"/ompx {\"callId\":\"<callId>\",\"verb\":\"<verb>\",\"args\":{}}"}
```

- The app checks that `get_available_commands` lists `ompx` as an extension command before the handshake.
  Without a successful `hello`, or if the command disappears, it sends no further calls: omp would treat an
  unknown command as a chat prompt. Machine settings, roles and providers use the machine's control process
  without project options when the active chat has no companion.
- The argument is one line of JSON: `{callId, verb, args}`. `args` is always an object (`{}` when empty).
- `callId` is unique across devices: `<deviceId>:<counter>`.
- Extension commands run before the agent, even while it streams, and add nothing to the transcript.
- omp answers the `prompt` with a normal response and later `prompt_result{agentInvoked:false}`. The app
  ignores both except a failed response (`success:false`), which fails the call.
- A handler exception surfaces as omp's `extension_error` frame with `extensionPath: "command:ompx"`.
  The companion catches its own errors and answers with an error reply instead; `extension_error` means
  a companion bug.
- The reply is written before the handler returns, so it always precedes the call's `prompt_result`.
- A call whose argument is not `{callId, verb, args}` gets a `bad_request` reply; its `callId` is the
  argument's `callId` when that is a non-empty string, otherwise `null`. Unknown `args` keys are
  `bad_request` too.

## Secret files

Calls travel through `in.jsonl` on the host, so a secret travels as a file: the app uploads it over SFTP as a
new file `<home>/.ompanion/tmp/OMPANION_<16 lowercase hex digits>.secret` with mode 0600 and names it in the call
(`settings.set` `valueFile`, `accounts.setKey` `keyFile`). The companion accepts only an absolute path of a
regular file, not a symbolic link, with that name, whose real path lies directly in the real path of
`<home>/.ompanion/tmp` (`<home>` is omp's home directory), and, except on Windows, whose mode is exactly 0600.
Anything else is `bad_request`, and that file is neither read nor deleted. A missing file is `not_found`. An
accepted file is deleted once read, also when the call then fails. The app deletes its upload after every call,
so a refused file does not stay behind.

## Frames (companion → app)

Every frame has `"type": "ompx"` and a `kind`.

| kind | Shape | Meaning |
|---|---|---|
| `reply` | `{type, kind, callId, ok: true, result}` | call succeeded |
| `reply` | `{type, kind, callId, ok: false, error: {code, message}}` | call failed |
| `event` | `{type, kind, event, data, callId?}` | pushed state change; every attached device sees it. `callId` only on events of a running streaming call |
| `request` | `{type, kind, id, method, params}` | companion asks the user something (for example `ask`) |

Error codes: `bad_request` (unknown verb, invalid args), `unsupported` (omp lacks the API the verb needs),
`busy` (session streaming or compacting where the verb needs idle), `not_found`, `failed` (anything else;
`message` carries the cause).

Answering a `request`:

```json
{"type":"extension_ui_response","id":"<id>","value":"<result as a JSON string>"}
{"type":"extension_ui_response","id":"<id>","cancelled":true}
```

The first answer wins. omp ignores responses with an unknown id, so a second device's late answer is
harmless. When a request settles the companion emits `request.settled {id}` so every device dismisses
its dialog.

Streaming verbs (for example `exec.bash`) emit `event` frames carrying their `callId` while running and
a `reply` at the end.

Frames above 1 MiB need protocol v2 (`rpc_chunk`); the app always negotiates v2.

## Fallback channel

If a future omp removes `ctx.ui.output`, the companion sends each frame as the text of
`ctx.ui.setStatus("ompx", <frame JSON>)`, which reaches the app as
`{"type":"extension_ui_request","method":"setStatus","statusKey":"ompx","statusText":"<frame JSON>"}`.
`hello` reports which channel is active; companion requests are unavailable on the fallback channel.

## Verbs

Each section below is owned by the agent that implements it and lists exact `args`, `result` and
events. Types use TypeScript notation.

### hello

`args: {}` → `result: {companion: {version: string}, omp: {version: string}, channel: "output" | "status", verbs: string[], events: string[]}`

`verbs` and `events` are sorted and cover every companion module.

### Core types

```ts
type Pause = { paused: boolean; pausedAt: number | null }; // host epoch ms the current pause began
type Queue = { steering: string[]; followUp: string[]; count: number };
type Restored = { text: string; images?: { type: "image"; data: string; mimeType: string }[] };
type Provenance = "env" | "runtime" | "overlay" | "project" | "global" | "default";
type SettingValue =
  | { path: string; value: unknown; provenance: Provenance }
  | { path: string; provenance: Provenance; redacted: true };
type Roles = {
  storage: "global" | "project";
  roles: {
    role: string; name: string; tag: string | null; section: "chat" | "kind";
    model: string | null; provenance: Provenance; global: string | null; project: string | null;
  }[];
};
```

### state.snapshot

`args: {}` → `result: {pause: Pause, queue: Queue, requests: {id: string, method: string, params: unknown}[],
goal: Goal | null, loop: LoopState | null}`

What a device needs on attach besides RPC `get_state`. `requests` are companion requests still open
(for example an `ask` dialog); each ends with `request.settled`. `goal` is the session's goal-mode goal (null when
there is none, after a drop and after the completion exit) and `loop` the loop state (see "Goal mode and loop mode:
common rules"); both override whatever a device carried over from before an attach or resync.

### pause.set

`args: {paused: boolean}` → `result: Pause`. Event `pause.changed` with `Pause` on every transition.

- Drives omp's process-wide `agentPauseGate`, the TUI's `/pause`: every agent loop of the process (main,
  subagents, advisor) parks before its next model call or tool start. A model stream already running
  and a tool already started finish first. A run started while paused waits before its first model
  call. Queued messages stay queued.
- RPC `abort` unwinds a parked run; the gate stays engaged until someone resumes.
- Setting the state the gate already has changes nothing and emits nothing.

### queue.get, queue.pop, queue.take, queue.clear

- `queue.get` `args: {}` → `result: Queue`.
- `queue.pop` `args: {}` → `result: Restored | null`: removes the last user-queued message, steering
  first, for restoring into the composer (the TUI's dequeue). `null` when there is none.
- `queue.take` `args: {mode: "steering" | "followUp", index: number}` → `result: Restored | null`: removes
  the message at `index` of `Queue.steering` or `Queue.followUp`, with the hidden notices queued right
  before it, as `queue.pop` does for the last one. `null` when `index` is past the end. `failed` "The running
  response already took this message; it can no longer be removed." for a steering row live steering already gave
  the running response (below).
- `queue.clear` `args: {interrupt?: boolean}` → `result: {steering: Restored[], followUp: Restored[]}`:
  removes every user-queued message and returns them. Queued messages omp itself authored stay, unless
  `interrupt` is true: then only advisor cards stay, so the RPC `abort` that follows cannot deliver an
  internal steer and restart the run.

Stop, as the TUI's Esc does it: `queue.clear {interrupt: true}`, restore what it returns into the
composer, RPC `abort`, then `pause.set {paused: false}` when paused, because `abort` leaves the gate
engaged and the next run would park again.

`Queue.steering` and `Queue.followUp` are omp's own queue lists (`getQueuedMessages`): the texts of user-queued
messages (`"[Image]"` for an image-only one). From omp 18.4.4 they leave out user messages an agent or extension
handed off (`attribution: "agent"`), which stay queued. From 18.3.3, `Queue.steering` starts with the steering that
live steering (OpenAI Codex over WebSocket) already gave the running response, until the transcript records it.
`count` is omp's `queuedMessageCount`, which also counts messages omp queued itself and hand-offs, so it can exceed
the two lists.

Event `queue.changed` with `Queue` whenever it differs from the last one pushed. omp 18.3.1 emits nothing when a
message is queued (18.4.4+ emits its own `queue_update`), and no session event comes while a run is parked, so the
companion checks on every session event and every 250 ms while the session streams.

### settings.schema

`args: {}` → `result: {tabs: string[], settings: SettingSchema[], conditions: Record<string, boolean>}`

```ts
type SettingSchema = {
  path: string; // dotted id, as written in config.yml
  type: "boolean" | "string" | "number" | "enum" | "array" | "record";
  default: unknown; // null when omp has none
  isCredential: boolean;
  enumValues?: string[];
  items?: { values: string[]; label: string }; // closed vocabulary of an array
  pathScoped?: { valuesKey: string }; // entries may be {path(s)/pathPrefix(es), values | <valuesKey>} objects
  env?: { name: string; fallback: boolean | "blank" }; // false: the variable overrides every layer
  ui?: {
    // absent: config-file-only setting, no settings-panel row
    tab: string; group?: string; label: string; description: string; warning?: string;
    condition?: string; // row shown only while conditions[condition] is true
    options?: { value: string; label: string; description?: string }[] | "runtime";
    secret?: boolean; ordered?: boolean;
  };
};
```

- `tabs` and `settings` follow omp's settings panel order. omp orders a tab's groups by a table in
  `pi-tui` overlays, which the compiled omp does not export; groups keep their first-appearance order.
- `options: "runtime"` is filled in for `theme.dark` and `theme.light` (installed themes).
  `composer.shape` stays `"runtime"`: its registry lives in `pi-tui` overlays, so the app offers free
  text. Option values of number settings are strings, as omp declares them.
- `conditions` are omp's own settings-panel predicates, evaluated now.

### settings.get

`args: {paths?: string[]}` → `result: {settings: SettingValue[], conditions: Record<string, boolean>}`;
every setting, in schema order, when `paths` is absent. Unknown path: `not_found`.

- `value` is what the settings layers hold (runtime override, then `--config` overlay, project,
  global, default), ignoring the environment, like omp's settings panel; `null` when unset without a
  default. `provenance` names the layer that supplies the effective value; `"env"` means the variable in
  the schema's `env.name` overrides `value`.
- A configured credential is reported as `redacted: true` without `value`: replies are stored in the
  run directory's `out.jsonl`.

### settings.set

`args: {path: string, scope: "global" | "override", value?: unknown, valueFile?: string}` →
`result: SettingValue`. Exactly one of `value` and `valueFile`.

- `global` persists to the profile's `config.yml`, on disk before the reply. `override` holds for this
  omp process only (`provenance: "runtime"`).
- `valueFile` names a secret file (see "Secret files") holding the JSON value. Credentials (`isCredential`)
  must use it. A file without a JSON value is `bad_request`.
- A value omp rejects (type, enum, validation) is `bad_request` with omp's message.
- omp has no writer for project settings: edit `<cwd>/.omp/config.yml` over SFTP; omp watches it and
  `settings.changed` follows.

### settings.unset

`args: {path: string, scope: "global" | "override"}` → `result: SettingValue`. `global` removes the key
from `config.yml` (on disk before the reply); `override` drops the runtime override.

Event `settings.changed` with `{settings: SettingValue[], conditions: Record<string, boolean>}`: the
settings whose effective value changed, from any source (these verbs, the config file watcher, other
extensions), batched per microtask.

### roles.get

`args: {}` → `result: Roles`

- `roles` are omp's known model roles: the built-ins it shows, then custom roles from cycle order,
  assignments and tags.
- `model` is the effective selector (`provider/id`, optionally `:thinking`); `null` means
  auto-selection. `global` and `project` are the values of those two layers.
- `storage` is the `modelRoleStorage` setting: where omp's model picker saves assignments.
- The `default` role pinned by omp's `--model` flag reports `provenance: "runtime"`.

### roles.set

`args: {role: string, model: string | null, scope: "global" | "project"}` → `result: Roles`

- `global` writes `modelRoles` in the profile's `config.yml`; `project` writes `<cwd>/.omp/config.yml`.
  `null` clears the role in that scope. On disk before the reply.
- It writes the assignment only; RPC `set_model` switches the live session's model.

Event `roles.changed` with `Roles` whenever the `modelRoles` setting changes.

### roles.models

`args: {role: string}` → `result: {models: {provider, id, name, reasoning, input, contextWindow?, maxTokens?}[]}`

- The available models omp lets the role use (`roleCandidatePool`), the pool omp's own picker and the role's users
  choose from: chat roles take chat models (`tiny` and `memory` tiny ones too), `judge` judge, tiny and chat models,
  `image`, `speech`, `dictation` and `web` models of their kind. RPC `get_available_models` lists chat models only.
- A custom role takes chat models. Only the listed fields: full model entries of every chat model run to megabytes.

### models.recent

`args: {}` → `result: {models: string[]}`: the machine's most recently used models, newest first, as `provider/id`.

- omp's `model_usage` table in its `agent.db`, which its own model picker and `^` list order by: every model switch
  (RPC `set_model`, cycling, a fallback, the TUI's picker) moves its model to the front, in any session of that omp
  profile. omp keeps whole seconds, so switches within one second come back in either order.
- Empty when omp has no storage (its `agent.db` did not open).

### request.settled

Event `{id: string}`, once per companion request, when it is answered, cancelled, times out or is
aborted.

### run.idleExit

Event `{idleMs: number}`, no `callId`, sent right before the companion ends the omp of a detached run that sat
idle for `idleMs`. Only a run's launch turns it on (`OMPANION_RUN` and `OMPANION_IDLE_EXIT_MS`, `host-launch.md`, "Idle
exit"); the control process never sends it. Code: `companion/src/idle.ts`.

- Idle means no session event, companion call or command, pause change or roster change for `idleMs`, and nothing an
  exit would cut short or lose: a turn, compaction, retry, handoff, user bash, post-prompt work, an admitted prompt or
  a session switch; queued steering or follow-up messages; background jobs or their undelivered results; the pause
  gate engaged; an open companion request; loop mode on, paused or not (it is not persisted); an `active` goal; a
  subagent `running`; a companion call or command in flight. Any of these starts the idle time again. A paused or
  budget-limited goal is restored from the session file, so it does not hold the run.
- After the event the companion closes omp's input the way the app's graceful stop does: on POSIX it kills the feeding
  `tail` in `tail.pid` (only while that pid's command line names the run's `in.jsonl`), on Windows it creates
  `in.jsonl.stop`. omp drains and exits 0, and `ompanion_exit` follows in `out.jsonl`.
- A prompt a device appends while omp stops is lost with the process.
- A stop that leaves omp running is tried again after another `idleMs` without activity: a failed one (logged to omp's
  log and shown as an error notice) and one that found no feeder to kill alike. The event is sent once per idle
  stretch, not again for a retry with no activity since.

### notify.test

`args: {}` → `result: {}`. Sends a `test` push notification to the calling device, the `deviceId` prefix of the
`callId`, through the relay its registration file names; the control process answers it too. `not_found` when that
device has no valid registration (`<home>/.ompanion/push/<deviceId>.json`); `failed` with the relay's status and
error, or the network error, as the message. A `410` also deletes the registration unless the phone rewrote it
meanwhile. Code: `companion/src/notify.ts`.

The registration file, the payload and its encryption, the relay, and the `input`, `done` and `failed` notifications
a detached run sends by itself: `docs/contracts/push.md`. Those send no frame, except a `notify` warning, once per
process, for a registration file that is invalid and for a device the relay fails for (again after a later delivery
to it succeeded).

### Session verbs: common rules

Owner: CompanionSession (`companion/src/verbs/session.ts`, `companion/src/verbs/session/*.ts`).
`SessionState` is `{sessionId: string, sessionFile: string | null, leafId: string | null}`, read after the
verb ran. Times are epoch milliseconds.

Event `session.changed` `{reason: "fork" | "clear" | "delete" | "tree" | "label" | "new"} & SessionState`, no
`callId`: pushed after `session.fork`, `session.clear`, `session.delete` of the open session, `tree.navigate` and
`tree.label` succeed, and (`"new"`) after a `loop.mode: reset` loop started a new session, because omp sends no RPC
frame for them. Devices resync with `get_state`, `get_messages_page` and `get_entries`.

### sessions.list

`args: {cwd?: string, all?: boolean, limit?: number (1-1000, default 100), offset?: number (default 0)}`;
`cwd` and `all` together are `bad_request`. Default: the open session's project (its `--session-dir` too).
`result: {total: number, offset: number, sessions: SessionRow[]}` where `SessionRow` is
`{path, id, cwd, title: string | null, firstMessage: string | null, created: number | null, modified: number,
messageCount: number, assistantTurns: number | null, size: number, status: "complete" | "interrupted" |
"aborted" | "error" | "pending" | "unknown", parent: string | null, pinned: boolean}`. Same list as the TUI
resume picker: pinned sessions first, then newest; untitled sessions without an answer are left out unless
pinned. `parent` is the header's `parentSession`: a session id for forks, a path for
`new_session {parentSession}`. `messageCount` is omp's listing count: from omp 19.8 only the messages it finds in the
file's first 4 KB, so a lower bound.

### session.fork

`args: {}` → `result: SessionState & {parentSessionFile: string | null}`. Copies the conversation into a new
file and continues there; the original file stays. `busy` while streaming; `failed` when the session is not
persisted (`--no-session`) or an extension cancelled it. Emits `session.changed {reason: "fork"}`.

### session.clear

`args: {}` → `result: SessionState & {droppedCount: number}`. The TUI's `/clear`: aborts compaction, then
drops the model context in place; the file and its transcript stay, `sessionId` rotates. `busy` while a turn,
user bash or user Python runs. Emits `session.changed {reason: "clear"}`.

### session.delete

`args: {path: string, dropCurrent?: boolean}`.
- Another session: `result: {deleted: string, current: false}`. Deletes the file, its artifact directory and
  its `.bak` copies. Only `<sessions root>/<project>/<file>.jsonl`, or a `.jsonl` file directly in the open
  session's directory, is accepted (`bad_request` otherwise); a missing file is `not_found`. A process whose
  session is not persisted (`--no-session`, such as the machine's control process) has no session directory:
  it accepts the sessions root only.
- The open session: needs `dropCurrent: true` (`bad_request` otherwise). The TUI's `/delete`: starts a new
  session and deletes the old file. `result: {deleted, current: true} & SessionState` (the new session).
  `busy` while streaming; `failed` when an extension cancelled the new session or the file survived. Emits
  `session.changed {reason: "delete"}`.

### tree.get

`args: {}` → `result: {tree: TreeNode[], leafId: string | null}`: RPC `get_tree` with every entry reduced to what
the app's tree rows read. `TreeNode` is omp's `SessionTreeNode`, `{entry, children: TreeNode[], label?: string}`.
An entry keeps its string, number, boolean and null fields; a message entry its `message` with the same fields and,
except for a `toolResult`, its `content`: a string, or its `text` blocks and its `toolCall` blocks with their
`arguments`; a `custom_message` entry its `content` likewise and its `details.notes` with their scalar fields. Every
string is cut to 1,024 characters. Everything else goes: tool output, images, thinking, usage, `details` and `data`.
For a 26 MB session file `get_tree` is 30 MB, which goes through `out.jsonl` and rotates it under every attached
device; `tree.get` is 3.6 MB. A field the tree rows start reading must be kept here first.

### tree.navigate

`args: {entryId: string, summarize?: boolean, customInstructions?: string}`; `customInstructions` needs
`summarize: true`. Moves the leaf inside the same file (`session.navigateTree`). A user message rewinds past
itself and returns its text for the composer; any other entry becomes the leaf. `summarize` makes a model
call and records a `branch_summary` entry for the abandoned branch at the target.
`result: {cancelled: true, aborted: boolean} | ({cancelled: false, aborted: false, editorText: string | null,
editorImages: ImageContent[], summaryEntryId: string | null} & SessionState)`. `aborted` means `tree.abort`
stopped the summary; nothing moved. `not_found` for an unknown entry, `busy` while streaming. Emits
`session.changed {reason: "tree"}` when it moved.

### tree.abort

`args: {}` → `result: {}`. Stops a running `tree.navigate` summary (Esc in the TUI).

### tree.label

`args: {entryId: string, label: string | null}`; `null` clears. `result: {entryId, label: string | null} &
SessionState`. `not_found` for an unknown entry. Emits `session.changed {reason: "label"}`.

### context.breakdown

`args: {}` → `result: {model: {provider, id, name} | null, contextWindow: number, usedTokens: number,
autoCompactBufferTokens: number, freeTokens: number, categories: {id: "systemPrompt" | "systemTools" |
"systemContext" | "skills" | "messages", label: string, tokens: number}[], snapcompact: object | null,
boundaries: {thresholdPercent: number, speculationPercent: number | null} | null}`. The TUI's `/context` as
data; `snapcompact` is omp's `ContextSavingsEstimate` when a snapcompact setting is on; `boundaries` are the
auto-compaction marks for a gauge (`null` when compaction is off).

### session.localRoot

`args: {}` → `result: {path: string}`: the absolute, host-native directory `local://` resolves to for the open
session (omp's `resolveLocalRoot`): `<session file without .jsonl>/local`; on Windows, when that path reaches 180
characters, and for a process without a session file, `<temp dir>/omp-local/<session id>`. It may not exist yet.
The app writes composer attachments there over SFTP: uploaded files, which the prompt names as `@"<path>"` so omp
auto-reads them (omp refuses a prompt with an `@local://` mention), and pastes over 256 KB as `paste-<n>.md`, which
the prompt names as `local://paste-<n>.md`, as the TUI's "Attach as local file" does. Deleting the session
(`session.delete`) removes `<session file without .jsonl>/local` with the session's other artifacts; the temp-dir
form is left to the machine's temp cleanup, as omp leaves it.

### agents.list

`args: {}` → `result: {seq: number, agents: AgentRow[]}`: every agent of the registry, and the `seq` of the last
`agents.updated`. `AgentRow` is the part of omp's registry `AgentRef` the Agent Hub shows: `{id, displayName, kind:
"main" | "sub" | "advisor", parentId?: string, status: "running" | "idle" | "parked" | "aborted", sessionFile: string
| null, createdAt: number, lastActivity: number, activity?: string, history?: {agent?, resolvedModel?, metrics?}}`.
`activity` is cut to 200 UTF-16 code units, the last one `…`: a parked agent's is its task, which omp keeps up to
1,000 characters. `createdAt` and `lastActivity` are epoch ms but not always whole: a parked subagent read back from
its transcript takes `lastActivity` from the file's `mtimeMs`, and `createdAt` from `birthtimeMs` when the transcript
has no timestamp.

The registry is process-wide; omp itself registers a session's earlier subagents only when a task spawns or `agent://`
or `history://` is read. The companion registers the subagent and advisor transcripts of the session omp opens with
(the main session's `session_start`) and of every session it switches to (`session_switch`: new, resume, fork), the
way the TUI agent hub does when opened: `parked` rows (`aborted` for a killed one), then each transcript's `metrics`.
The scan runs in the background, so an `agents.list` answered meanwhile lacks them; they arrive by `agents.updated`.

Event `agents.updated {seq: number, agents: AgentRow[], removed: string[]}`, no `callId`: at most every 100 ms after
registry changes, the rows of the agents that changed since the previous event and the ids of those the registry
dropped. `seq` counts the events of the process from 1. `agents.list` answers with the registry as it is, so a device
seeded from it skips every event up to its `seq` and applies the later ones, which may repeat a change the snapshot
already holds. Advisors are listed read-only, as in the TUI agent hub.

A run keeps the companion it was launched with, so the app also handles the earlier one, whose `hello` lists the
event `agents.changed` instead: its `agents.list` has no `seq`, and `agents.changed {agents: AgentRow[]}` carries the
whole roster, each row with every field of `AgentRef` but the session.

### subagent.steer

`args: {id: string, text: string}` → `result: {id, delivery: "steer" | "prompt"}`. Revives a parked agent (and,
from omp 18.12.3, an `aborted` one, as `subagent.revive`), then sends `text` with `streamingBehavior: "steer"`:
`steer` when it joined a running turn, `prompt` when it started a turn on an idle agent (the reply comes once that
turn started). `not_found` for an unknown id, `bad_request` for the main agent (use RPC `steer`) or an advisor,
`failed` when the agent cannot be revived.

### subagent.kill

`args: {id: string}` → `result: {id, released: boolean, status: string | null}`. Aborts a running turn and
releases the agent with a tombstone, so it stays `aborted`: a persisted-agent scan lists it as killed, not parked.
Before omp 18.12.3 nothing revives it; from 18.12.3 a revive, a steer or a message from another agent reopens its
transcript (`AgentLifecycleManager.ensureLive`). Same id rules as `subagent.steer`.

### subagent.revive

`args: {id: string}` → `result: {id, status: string | null}`. Brings a parked agent back to `idle`, and from omp
18.12.3 an `aborted` one whose transcript omp can resume. `failed` for an agent omp cannot revive (an `aborted` one
before 18.12.3). Same id rules as `subagent.steer`.

### exec.bash

`args: {command: string, excludeFromContext?: boolean}`. The TUI's `!` (`!!` with `excludeFromContext`) in
the user's shell, without a PTY. Output streams as events `exec.chunk {text: string}` carrying this call's
`callId` (omp throttles chunks to one per 50 ms), then the reply:
`result: {output, exitCode: number | null, cancelled, timedOut, truncated, totalLines, totalBytes,
outputLines, outputBytes, artifactId: string | null, workingDir: string | null, images: ImageContent[]}`.
The run is recorded in the transcript as a `bashExecution` message, pushed as `message.appended`, and
`!command` goes into prompt history.

### exec.python

`args: {code: string, excludeFromContext?: boolean}`. The TUI's `$` / `$$` in the session's Python kernel.
Streams `exec.chunk {text}` like `exec.bash`, then `result: {output, exitCode: number | null, cancelled,
truncated, totalLines, totalBytes, outputLines, outputBytes, artifactId: string | null, displayOutputs:
({type: "json", data} | {type: "image", data, mimeType} | {type: "markdown"} | {type: "status", event})[],
stdinRequested: boolean}`. Recorded as a `pythonExecution` message, pushed as `message.appended`, and `$code`
goes into prompt history.

### exec.abort

`args: {}` → `result: {bash: boolean, python: boolean}` (what was running). Cancels user bash and user Python,
like Esc; aborting Python also stops the agent's own eval tool runs, as in the TUI. The cancelled call still
replies, with `cancelled: true`.

### message.appended

Event `{message: AgentMessage}`, no `callId` (every device applies it): the `bashExecution` or
`pythonExecution` message an `exec.bash` / `exec.python` call recorded, exactly as omp stores it and as
`get_messages` returns it. omp itself sends no frame for these messages. `excludeFromContext` runs are
recorded too, with `excludeFromContext: true`.
- Idle session: pushed right after omp appends the message, before the call's reply.
- Session streaming: omp holds the message until the next prompt starts and appends it right before that
  prompt's messages. The push comes then, before that run's `agent_start`; the call's reply came earlier.
- A session change before that prompt (new, switch, fork, branch, tree navigation) can put the message in
  another session or branch; then no push follows, and devices resync for the session change anyway.

Devices append it to the transcript, deduplicated by `role` + `timestamp`.

### compaction.started, compaction.ended

Events, no `callId`. omp sends no frame for a manual compaction (the `/compact` prompt, RPC `compact`) until it
ends: the prompt's response is `{agentInvoked: false}` at once and `command_output` "Compaction complete…" (from omp
19.8 the method's word, "Soft compacted…") or "Compaction failed: …" comes last; `auto_compaction_*` covers only
automatic compactions.
- `compaction.started` `{}`: a compaction began making its summary (omp's `session.compacting` hook, which
  fires after omp's no-op checks, so "Nothing to compact" starts nothing). Background speculation is left out.
- `compaction.ended` `{entry: CompactionEntry | null}`: the committed `compaction` entry, as `get_entries`
  returns it without `details` and `preserveData`; or `null` when the compaction that started failed or was
  cancelled (seen within 250 ms). A committed compaction always ends with its entry, also an automatic one
  and one an extension supplied, with or without a start.

Devices show the run as compacting between the two and add the entry's divider, deduplicated like the
`compact` response's.

### title.changed

Event `{title: string}`, no `callId`: the open session's new title, whatever set it, because omp sends no frame for a
title it sets itself. omp titles a session automatically only in the TUI and for a CLI's initial message: rpc and
rpc-ui mode set `PI_NO_TITLE`, and the RPC `prompt` never asks for a title. The companion clears `PI_NO_TITLE`, which
brings back the retitle after a todo replan (`title.refreshOnReplan`), and titles from the text of every user message
the main session receives (the messages `history.search` records):

- omp before 18.8.7: the companion calls omp's `maybeStartTitleGeneration`, so omp's own rules apply as in the TUI:
  only an unnamed session, no title for a greeting, a retry from the conversation once a declined message has an
  answer.
- omp 18.8.7 and later: titling is private to the TUI session (`autoTitle`), so the companion calls omp's
  `generateTitle` itself under the same gate (unnamed session, no low-signal message, one request at a time); a
  declined message waits for the next one. The TUI's default `title.generator: fork` path is private too, so a session
  titled this way gets a plain title, without the TUI's `<icon> <CODE>:` card.

The title model is omp's (`tiny`, `commit`, `smol` roles, then the session's model). Devices show the title at once.
Code: `companion/src/verbs/session/title.ts`.

### history.search

`args: {query?: string, limit?: number (1-1000, default 100)}` → `result: {entries: {prompt: string,
createdAt: number, cwd: string | null, sessionId: string | null, useCount: number}[]}`, newest first. Without
`query`: the most recent prompts. Reads omp's `history.db`, the store behind the TUI's Up arrow and Ctrl+R. omp
writes it only from the TUI editor, so RPC prompts never reach it on their own (from omp 18.4.10 they fire `input`,
but omp still records nothing for them). The companion records every user message the main session receives
(prompts, steers, follow-ups, after template expansion) plus `exec.bash` / `exec.python` lines; agent-injected
messages are skipped.

### accounts.list

`args: {}` → `result: {sessionId, currentProvider: string | null, providers: {provider, name, source:
{kind: "runtime" | "config" | "oauth" | "api_key" | "env", envVar: string | null, concrete: boolean} | null,
sourceText: string | null, credentials: {credentialId: number, type: "oauth" | "api_key", label, detail,
active: boolean, sticky: boolean, pinnable: boolean, identity: {email, accountId, projectId, enterpriseUrl,
orgId, orgName, expires} | null}[]}[], logins: {provider: string, kind: "key" | "optional_key" | "flow"}[]}`.
`providers`: one row per provider with stored credentials, plus the current model's provider, plus every
provider omp does not define itself (added by models.yml or an extension), with or without auth. `active`: the
account this session uses (the TUI logout list's mark); `sticky`: the OAuth account pinned or affine to this
session (`/session pin`); `pinnable`: an OAuth account of the current model's provider. Tokens and keys are
never included. `logins`: one row per provider of omp's `/login` list. `key`: the login only asks for an API
key, which `accounts.setKey` stores the same way; `optional_key`: the key may be left empty (a local server);
`flow`: a browser, device-code or multi-prompt sign-in that only omp's `login` runs. omp gives extensions no
login kind at runtime, so the companion takes it from the auth policies of the omp release it is built
against; a provider added after that release is `flow`.

### accounts.logout

`args: {provider: string, credentialId: number}` → `result: {provider, credentialId, remainingSource: string |
null}`. Removes one stored credential and refreshes the provider's models; `remainingSource` names auth that
still applies (env, config). `not_found` when no such stored credential exists.

### accounts.pin

`args: {credentialId: number}` → `result: {provider, credentialId}`. Pins an OAuth account of the current
model's provider to this session. `busy` while streaming, `not_found` for an account of another provider or an
unknown id, `failed` without a model or when an `--api-key` / `models.yml` key overrides OAuth.

### accounts.setKey

`args: {provider: string, keyFile: string}` → `result: {provider, credentialId: number}`. `keyFile` names a
secret file (see "Secret files") holding the API key. The companion stores the trimmed key as omp's `/login`
stores a pasted key (`api_key`, `source: "login"`) and refreshes the provider's models; an empty key is
`bad_request`. The key never appears in a frame, an error or a log line. Provider-specific key validation that
some `/login` flows do is skipped.

### btw

`args: {prompt: string, recordId?: string}`. The TUI's `/btw`: an ephemeral side turn over the current
context that adds nothing to the transcript, saved to the session's BTW history (the TUI's `/btw` history
shows it). `recordId` continues an earlier side conversation. Text streams as events `btw.delta {text}`
carrying this call's `callId`, then `result: {recordId: string, status: "complete" | "cancelled", answer:
string}`; the app shows `answer`, which can differ from the joined deltas (omp dedupes repeated replies).
One side question at a time: `busy` while another runs. `not_found` for an unknown `recordId`, `failed`
without a model or when the model call fails.

### btw.abort

`args: {}` → `result: {aborted: boolean}`. Cancels the running `btw`, which then replies with
`status: "cancelled"` and the text streamed so far.

### Goal mode and loop mode: common rules

Owner: CompanionGoalLoop (`companion/src/verbs/session/goal.ts`, `companion/src/verbs/session/loop.ts`). The
companion runs omp's TUI goal mode, guided goal and loop mode (`interactive-mode.ts` of 18.3.1, plus 18.4's hold for
blocked todos) inside the rpc process, so a goal or a loop keeps going with no device attached: same grammar, state
transitions, prompt texts, notice texts, 800 ms delays and session-file entries. The differences are listed at the
end of this section.

omp 18.4.11+ runs a goal controller of its own in rpc mode (`RpcGoalController`, behind the RPC `goal` command; the
companion detects it by `pi.pi.RpcClient` having a `goal` method). With it, the companion leaves the restore to omp,
stands down from continuing when `goal.continuationModes` contains `rpc`, and applies its drop rule for the tools
after the controller's own restore (below).

omp 19.8+ also runs `/goal`, `/guided-goal` and `/loop` as rpc builtins, ahead of extension commands, and lists them
as `builtin` in `get_available_commands`. The companion takes a prompt starting with one of these names in its `input`
hook, which runs before both, so a typed command reaches the companion's goal and loop modes on every omp.

```ts
// omp's own goal, exactly as `goal_updated` carries it.
type Goal = {
  id: string; objective: string;
  status: "active" | "paused" | "budget-limited" | "complete" | "dropped";
  tokenBudget?: number; tokensUsed: number; timeUsedSeconds: number;
  createdAt: number; updatedAt: number; // epoch ms
};
type Limit = { kind: "iterations"; total: number } | { kind: "duration"; ms: number };
type Condition = { kind: "while" | "until"; command: string };
type LoopState = {
  paused: boolean;        // suspended (Esc, loop.suspend): the next idle user prompt resumes the loop
  prompt: string | null;  // repeated after every turn; null while waiting for the next prompt
  limit: null
    | { kind: "iterations"; total: number; remaining: number }
    | { kind: "duration"; ms: number; deadline: number }; // deadline: host epoch ms, set when the loop was enabled
  condition: Condition | null;
  iterations: number;     // automatic repetitions started so far
};
```

- Goal state reaches devices through omp's own `goal_updated` frame (`{type: "goal_updated", goal: Goal | null,
  state?: {enabled, mode: "active" | "exiting", reason?, goal}}`) and `state.snapshot`'s `goal`; the companion adds
  no goal event. Loop state has no omp frame: `loop.changed` and `state.snapshot`'s `loop`. Loop off is `null`.
- Refusals fail with the TUI's text: `unsupported` when `goal.enabled` is off ("Goal mode is disabled. Enable it in
  settings (goal.enabled)."); `failed` for plan or vibe mode ("Exit plan mode first.", "Exit vibe mode first.") and
  state conflicts; `bad_request` for malformed arguments. Verbs push no notices; the slash commands do.
- Goal verbs check plan mode, vibe mode and `goal.enabled` first, as every `/goal` does.

### goal.set

`args: {objective: string}` → `result: {goal: Goal}`. `/goal set <objective>`: starts a goal, or replaces a running
(active or budget-limited) one with a fresh id and zero usage. Turns the `goal` tool on, then submits the objective
as a visible user prompt: a turn of its own when idle, a steer while streaming. omp puts its hidden
`goal-mode-context` message in front of it. `failed` "Resume the current goal first, or drop it before setting a new
objective." for a paused goal; `bad_request` for a blank objective.

### goal.pause, goal.resume

`args: {}` → `result: {goal: Goal}`. `/goal pause` and `/goal resume`. Pausing stops continuations; `failed` "No
active goal to pause." without a running goal. Resuming reactivates a paused goal (also one over its budget) and
schedules a continuation 800 ms later; `failed` "No paused goal to resume.". RPC `abort` already pauses an active
goal inside omp.

### goal.drop

`args: {}` → `result: {goal: null}`. `/goal drop` after its confirmation (the verb does not ask; the app does).
omp emits `goal_updated` with status `dropped`, then clears the goal. Dropping a running goal restores the tools that
were on before goal mode (before the interview for a guided goal); a goal dropped while paused leaves the tools as
they are, `goal` on, as in the TUI. With omp's goal controller the companion applies this after the controller's own
restore, which would otherwise win. `failed` "No goal to drop.".

### goal.budget

`args: {tokenBudget: number | null}` (an integer ≥ 1, or `null` for no budget) → `result: {goal: Goal}`. `/goal
budget N` / `off`. A budget at or below the usage makes an active goal `budget-limited`; a larger one (or none)
makes a budget-limited goal active again. Lifts the stall hold and schedules a continuation. `failed` "Resume the goal
before adjusting the budget." (paused), "No active goal.", "Goal is already complete.".

### goal.guided

`args: {initial: string | null}` → `result: null`. `/guided-goal [rough objective]`: turns the `goal` tool on and sends
omp's interview kickoff (`prompts/goals/guided-goal-interview.md` of omp 18.3.1, copied into the companion) as a
hidden synthetic developer prompt, queued as a follow-up while streaming. The model interviews the user in normal
turns and ends with `goal({op: "create"})`, which starts the goal and its continuations. `failed` "Goal mode is already
active. Use /goal to manage it, or /goal drop to start over." or the paused-goal text of `goal.set`.

### Goal continuation, completion and restore

- Continuation: 800 ms after each terminal `agent_end` (the turn settled) while loop mode is off (also when
  suspended), `goal.continuationModes` contains `interactive` (and, with omp's goal controller, not `rpc`: omp
  continues the goal itself then), plan mode is off, the goal is enabled and `active`, no stall hold applies, and the
  todo list's open work is not all blocked (no `pending` or `in_progress` task while one is `blocked`: omp 18.4's
  wait for the user). The text is omp's `goal-continuation.md`, built at that moment; it is sent as
  `promptCustomMessage({customType: "goal-continuation", display: false, attribution: "agent"}, {streamingBehavior:
  "followUp"})`, so omp prepends its `goal-mode-context`. When it is due, loop mode or plan mode turned on since, or
  open work now all blocked, cancels it; a streaming or post-prompt-busy session drops it (the next terminal
  `agent_end` schedules again); a compaction, a prompt or companion call still being admitted, or a session switch,
  new session or branch still in progress, retries it 800 ms later. `agent_start` cancels a pending one.
- Failed submission: an objective or continuation that starts no turn (omp threw, shown as an error notice, or
  dropped it before the agent) schedules the next continuation 800 ms later; each further failure in a row doubles
  the wait, up to 60 s. A turn that starts resets it.
- Stall hold: after a continuation turn, its tool calls (name, arguments) and results (name, content, error) are
  hashed. None, or the same as the previous continuation's, holds further continuations until a non-synthetic user
  message, `goal.set`, `goal.budget` or a turn that was not a continuation.
- Completion: after the turn in which the model called `goal({op: "complete"})` ends, the companion writes
  `mode_change` `none` and a `custom` entry `goal-completed` `{objective, tokensUsed, tokenBudget, timeUsedSeconds}`
  and clears the goal (no `goal_updated` follows; `state.snapshot`'s `goal` is `null`). The tools stay as they are.
- Budget: omp marks the goal `budget-limited` and, when that happens at a tool result, steers the model once with a
  hidden `goal-budget-limit` message; no continuation follows.
- Restore: when the process starts, the last `mode_change` of the branch comes back: an active goal as `paused`
  (a `goal_paused` entry is written), a paused one as paused, each with the `goal` tool on. `switch_session` and
  `branch` (through omp's session-switch reconciler) keep a running goal running and clear the previous session's
  goal first, restoring its tools. `new_session` keeps the goal in memory, paused by omp's abort, as the TUI does.
  With omp's goal controller, omp itself restores at startup and after every switch, branch, open and new session
  (RPC commands and extension actions), with the same outcome; the companion only drops its own record of the
  previous session's goal. `new_session` then clears the goal: the new session has none.

### loop.enable

`args: {limit: Limit | null, condition: Condition | null, prompt: string | null}` (all three keys required) →
`result: {loop: LoopState}`. `/loop …` while loop mode is off. A duration's deadline starts now. A non-null `prompt`
is submitted at once like a typed prompt (steer behaviour) and becomes the loop prompt: at once when idle, once omp
accepted it while streaming. `failed` "Loop mode is already on."; `bad_request` for a malformed limit or condition.

### loop.suspend, loop.disable

- `loop.suspend` `args: {}` → `result: {loop: LoopState | null}`: the TUI's Esc on a loop. Drops the loop prompt,
  cancels a pending iteration and a running condition command; `paused: true`. The next idle user prompt resumes the
  loop with that prompt. No-op when off or already paused. It does not abort the running turn (RPC `abort` does).
- `loop.disable` `args: {}` → `result: {loop: null}`: `/loop` while on. No-op when off.

### Loop iterations

- Process-wide and not persisted: a loop survives new and switched sessions, not a restart.
- The loop prompt is the first user message of a run that started after a terminal `agent_end`, before any assistant
  message: a prompt a device sent while the session was idle. Steers and follow-ups never replace it, nor do prompts
  the companion submits itself (a goal's objective).
- 800 ms after each terminal `agent_end`, with a loop prompt: a busy session (streaming, compacting, post-prompt work,
  a prompt being admitted, a session switch, new session or branch in progress) retries 800 ms later. Then, in order:
  `loop.mode: reset` with vibe mode on disables ("Exit vibe mode before using reset loops. Loop mode disabled."); a
  spent limit disables ("Loop limit reached. Loop mode disabled."); the condition command runs (the session's cwd,
  `loop.conditionTimeoutMs`); one iteration is counted; `loop.mode: compact` compacts (warning "Nothing to compact (no
  messages yet)", errors "Compaction cancelled", "Compaction failed: …") and `reset` starts a new session and emits
  `session.changed {reason: "new"}`; a passed duration disables ("Loop time limit reached. Loop mode disabled."); the
  prompt is submitted with follow-up behaviour. A prompt that starts no turn, or fails (error notice), suspends the
  loop.
- `/loop N` runs the prompt N + 1 times: the typed first run counts no iteration.
- Condition verdicts, by exit status: `--while` continues on 0 and ends on 1 ("Loop condition `<cmd>` no longer holds.
  Loop mode disabled."); `--until` continues on 1 and ends on 0 ("Loop condition `<cmd>` is now satisfied. Loop mode
  disabled."). Any other status, a timeout or a spawn failure ends it too ("Loop condition `<cmd>` failed (exit N)[:
  <first output line>]. Loop mode disabled.", "… timed out after <timeout>. …", "… could not run: …"). `<cmd>` is
  cut to 60 columns. A loop the companion disables shows its message as an `info` notice.

### loop.changed

Event `{loop: LoopState | null}`, no `callId`: the whole state, pushed on every change (enable, prompt taken, iteration
counted, suspend, disable) and never for a state the devices already have.

### Slash commands: goal, guided-goal, loop

Extension commands with omp's descriptions. `get_available_commands` lists them with `source: "extension"` and omp's
fixed hint `"arguments"`; they run before the agent, also while it streams. Like the TUI's builtins they run outside
omp's prompt admission: the `prompt` is done (its `prompt_result` comes) at once, and a dialog they wait on holds
neither the goal continuation nor the loop. Dialogs are omp's own UI requests (`select`, `confirm`, `editor`);
notices are `notify` requests whose `notifyType` is `info` (the TUI's status line), `warning` or `error`. Every
`/goal` and `/guided-goal` first refuses plan mode, vibe mode and `goal.enabled` off (warnings, texts above).

| Input | State | Result |
|---|---|---|
| `/goal <objective>` | none | starts it (`goal.set`) |
| | running | info "Goal mode is already active. Use /goal to manage it, or /goal drop to start over." |
| | paused | warning "Resume the current goal first, or drop it before setting a new objective." |
| `/goal` | none | editor "Goal objective"; empty cancels |
| | running | select "Goal: `<summary>` (`<status>`)": Show details, Adjust budget…, Pause, Drop |
| | paused | select "Goal paused: `<summary>`": Resume, Show details, Adjust budget…, Drop |
| `/goal set [objective]` | any | `goal.set`; without an objective, the editor first |
| `/goal show` | any | info "No goal set.", or the lines `Objective: …`, `Status: <status>[ (paused)]`, `Tokens: <used> / <budget> (<left> left)` or `Tokens: <used> (no budget)`, `Time spent: <n>s|m|h|d` |
| `/goal pause`, `resume` | any | info "Goal mode paused." / "Goal mode resumed.", or the verbs' warnings |
| `/goal drop` | any | confirm "Drop goal?" / "This removes the goal record. Accumulated usage stays in the session log.", then info "Goal dropped."; warning "No goal to drop." |
| `/goal budget [N\|off]` | any | info "Goal budget set to N." / "Goal budget cleared."; error "Goal budget must be a positive integer or \`off\`." (N is read with `parseInt`: `12abc` is 12); the verb's warnings; without an argument, editor "Goal budget (number, \`off\`, or empty to cancel)" prefilled with the budget |
| `/guided-goal [idea]` | any | `goal.guided`; its refusals as notices |
| `/loop [count\|duration] [--while\|--until '<cmd>'] [prompt]` | off | enables; info "Loop mode enabled.[ Limited to `<limit>`.][ `<remaining>`.][ Continuing while\|until \`<cmd>\` succeeds.] Repeating it after each turn.\|Your next prompt will repeat after each turn. Esc suspends the ongoing loop; /loop again to disable."; parse errors are error notices with omp's `parseLoopArgs` texts |
| `/loop …` | on | disables, info "Loop mode disabled."; arguments are ignored |

`<summary>` is the objective, cut to 47 characters plus "…" when longer than 48. The paused menu's "Adjust budget…"
ends in "No active goal.", as in the TUI.

### Differences from the TUI

- The TUI holds a continuation or iteration while its editor has a draft; the machine cannot see a device's composer.
- A `/skill:` prompt does not become the loop prompt: rpc-ui runs skills outside the session's prompt path.
- The loop repeats the text omp sent the model (after prompt-template expansion); the TUI re-expands the typed text.
- A prompt that starts no turn leaves a waiting loop waiting; the TUI marks it paused.
- Images attached to `/goal <objective>` or `/guided-goal` are not forwarded: extension commands receive text only.
- A continuation due while a prompt or companion call is being admitted, or while omp compacts, is retried 800 ms later
  instead of dropped; the TUI drops it during a compaction, and its goal waits for the user.
- A continuation or iteration due while a session switch, new session or branch is in progress waits for it; the
  TUI's timers do not look, and would submit into the disconnected agent.
- A continuation after failed submissions backs off (doubling, up to 60 s); the TUI's main loop retries every 800 ms.
- A `reset` iteration shows no "New session started" line; devices resync and show the new session.
- The TUI-only paused plan mode ("Plan mode is paused — run /plan again to fully exit.") does not exist in rpc-ui.
- The app's budget field parses strictly: `12abc` is refused with the TUI's error text, where the TUI's `parseInt`
  takes 12. The typed `/goal budget 12abc` stays lenient.
- The app offers no budget field for a paused goal; the TUI's paused menu offers "Adjust budget…", which then fails
  with "No active goal.".
- A duration loop's time left is counted on the device's clock against the machine's `deadline`, so clock skew between
  the two shows in the label.
- The app's composer toolbar can show a goal and a loop at once; the TUI footer shows one mode segment (the goal wins).
- A synthetic developer message (the guided-goal kickoff, omp's continuation after a compaction) starts a new turn in
  the app's transcript, so the reply it prompts is not folded into the previous turn; like the TUI, the app shows no
  row for the message itself.
- With omp's goal controller (18.4.11+), `new_session` clears the goal; the TUI keeps it paused in memory.
- With omp's goal controller, a switch away from a session whose goal the model created in a `/guided-goal` interview
  leaves the `goal` tool on in the target session: the controller restores the tool set it saw at the goal's creation,
  which already held `goal`, after the companion's reconciler has run.
- With `rpc` in `goal.continuationModes` and omp's goal controller, omp continues the goal by its own rules: as soon
  as the session is idle instead of 800 ms later, also while loop mode is on, and unseen by the push notifications,
  which send `done` after each of those turns in a detached run.

<!-- verb sections are appended by their implementers -->

## Requests (companion → app)

### ask

Sent when omp's `ask` tool up to 18.18.2 (or any extension) calls `ctx.ui.askDialog`, which the companion installs in
rpc-ui as an own property of omp's RPC UI object. omp 18.3.1's RPC UI object has no `askDialog`; from 18.4.9 its class
declares a getter without a setter that returns omp's own RPC ask dialog (`extension_ui_request` method `ask`) only
after a host sent `set_ask_dialog`. The companion's own property shadows that getter, and it never sends
`set_ask_dialog`. Without the companion's dialog omp degrades `ask` to one `select`/`editor` dialog per question.

```ts
type AskParams = {
  questions: {
    id: string; question: string; header?: string;
    options: { label: string; description?: string; preview?: string }[];
    multi?: boolean; recommended?: number; // index into options
  }[];
  timeout?: number; // ms; from the `ask.timeout` setting, absent when 0 or in plan mode
  deadline?: number; // host epoch ms at which the timeout fires
};
type AskAnswer =
  | { kind: "submit"; results: { id: string; selectedOptions: string[]; customInput?: string; note?: string }[] }
  | { kind: "chat" };
```

- `results` has one entry per question, in order, with the same `id`. `selectedOptions` are option
  labels; at most one unless `multi`. `customInput` is the "Other" text.
- `chat`: the user wants to talk about it instead; the tool tells the model so.
- `cancelled: true` aborts the turn, like Esc in the TUI.
- The companion enforces the timeout itself, because no device may be attached: like the TUI dialog it
  answers every question with its recommended option (else the first), marked timed out.
- RPC `abort` while the question is open settles the request; later answers are ignored.
- An answer that does not fit the questions fails the tool call with an error the model sees.

### form

Sent when omp's `ask` tool from 18.18.3 (or any extension) calls `ctx.ui.formDialog(html, options)`: the model asks
with one HTML `<form>`. The companion installs `formDialog` on omp's RPC UI object as it installs `askDialog`, in place
of omp's own RPC handling, which walks the form one `select`/`input`/`editor` dialog per field or, in later omp, sends
the raw HTML. The companion parses the form with omp's own parser (`@oh-my-pi/pi-tui/html-form/parse` up to omp 19.1,
`@oh-my-pi/pi-coding-agent/tools/html-form/parse` from 19.2.0, loaded on the first form so every omp still loads the
companion) and sends what the TUI draws:

```ts
type Span = { text: string; style?: "code" | "strong" | "em" | "mark" }; // "\n" in text is a hard line break
type Content =
  | { kind: "text"; spans: Span[]; heading: boolean }
  | { kind: "list"; items: Span[][]; ordered: boolean }
  | { kind: "pre"; text: string } // also a Mermaid diagram, drawn as text
  | { kind: "table"; rows: Span[][][]; headerRows: number }
  | { kind: "image"; alt: string; uri: string | null }; // `data:` URI, null when the picture did not load
type Block =
  | Content
  | { kind: "choice"; name: string; question: string; label: Span[]; multi: boolean; select: boolean;
      other: boolean; required: boolean;
      options: { value: string; label: Span[]; checked: boolean; disabled: boolean }[] }
  | { kind: "input"; name: string; question: string; label: Span[]; type: string; multiline: boolean;
      value: string; placeholder: string; required: boolean; rows: number;
      min?: number; max?: number; pattern?: string; minLength?: number; maxLength?: number };
type Card = { name: string; question: string; blocks: Content[]; yes: string; no: string };
type FormParams = {
  sections: { title: Span[]; blocks: Block[] }[]; // a `<fieldset>` each, its legend the title
  cards?: Card[]; // a `<booldeck>`'s cards (omp 19.4.0+), in order; absent from older companions
  flagRules?: true; // omp 19.2.0+: an answer that breaks a field's rules is flagged and submitted
  timeout?: number; // ms; from the `ask.timeout` setting, absent when 0 or in plan mode
  deadline?: number; // host epoch ms at which the timeout fires
};
type FormAnswer = { kind: "submit"; data: Record<string, string | number | boolean | string[]> };
```

- Fields and cards without a `name` submit nothing and are left out. `question` is what the field answers: its label,
  the text right before it, its section's title, else its name; what a card asks: its first text, else its first
  picture's alt text, else its name. `checked` options and `value` are the form's preselection.
- `choice`: a radio group (`multi: false`), a checkbox group or multi-select (`multi: true`), a `<select>`
  (`select: true`). `other`: the UI adds a typed "Other" answer to the group.
- A card is a yes/no question with its content; `yes` and `no` are what the answers mean (the card's or its deck's
  `yes`/`no` attributes, else `Yes` and `No`). A form with a deck holds no other controls when omp's `ask` sends it.
- Pictures (`<img src>`: a URL, a `data:` URI, a `file:` URL, a path relative to the session's directory or `~/`; an
  inline `<svg>`) load on the host, as omp's TUI loaded them up to 19.1 (PNG, JPEG, GIF, WebP or SVG, at most 10 MiB,
  10 s for a URL), so the app fetches and reads nothing for them. A Mermaid diagram (`<pre class="mermaid">`) arrives
  as `pre` text drawn by omp's own renderer, as the TUI draws it, or as its source when that fails.
- `data` maps a field's `name` to its value: a radio's or single select's value, absent when none is chosen; a
  checkbox group's or multi-select's values, `[]` when none; an input's text, or a number for a `number` or `range`
  input. "Other" text takes the place of a radio's value, or comes after a group's values. A card's `name` maps to
  `true` (yes) or `false` (no), absent when skipped.
- The companion adds the form's hidden inputs. On omp before 19.2.0, whose TUI refuses an answer that breaks a field's
  rules, it checks every value with omp's own `fieldError` (`required`, `min`/`max`, `minlength`/`maxlength`, `email`,
  `url`, `pattern`), and the app does too before it submits; from 19.2.0 (`flagRules`) the app shows what breaks a rule
  and submits the answer anyway, as that TUI does. An answer that names an unknown field or card, a value no option
  has, a card answer that is not a boolean, or (before 19.2.0) a value that fails a rule fails the tool call with an
  error the model sees.
- `cancelled: true` aborts the turn, like Esc in the TUI. RPC `abort` while the form is open settles the request.
- The companion enforces the timeout itself: like the TUI it then submits the form's preselected values, marked timed
  out; cards stay unanswered.
