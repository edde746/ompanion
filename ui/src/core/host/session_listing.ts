// Port of packages/omp_core/lib/src/host/session_listing.dart.
import { asJsonObject, integer, isJsonObject, optString, string, type JsonObject } from "../rpc/json_fields";
import type { HostLink } from "../transport/host_link";
import { base64Decode } from "../util/base64";
import { script } from "../util/script";
import { splitLines } from "../util/text";
import { hostProbeIsWindows, type HostProbe } from "./probe";
import { newMarker, psQuote, runPosixScript, runPowerShell, scriptResultPayload, shQuote } from "./scripts";

/** One omp session file on a machine, from its fixed-width title slot and its header line. */
export interface SessionSummary {
  /** Host-native absolute path of the `.jsonl` file. */
  readonly path: string;
  readonly size: number;
  readonly modifiedMs: number;
  /**
   * The omp profile whose sessions directory holds the file; absent for the default profile and for explicitly listed
   * directories.
   */
  readonly profile?: string;
  /** Session id from the header. */
  readonly id: string;
  /** Current title: the title slot's, or the header's in files written before the slot existed. */
  readonly title?: string;
  /** `auto` or `user`. */
  readonly titleSource?: string;
  readonly cwd?: string;
  /** Header timestamp. */
  readonly createdMs?: number;
  readonly parentSession?: string;
  /** Session format version; absent for v1 files. */
  readonly version?: number;
  /**
   * Text of the first user message, on one line and at most [firstMessageLength] characters; absent when the file's
   * first 16 KiB hold none.
   */
  readonly firstMessage?: string;
  /**
   * The live run holding this session on the machine; set by `MachineRuntime.listSessions`, absent from the plain
   * listing and for sessions no omp process holds.
   */
  readonly runId?: string;
}

export function sessionSummaryRunning(summary: SessionSummary): boolean {
  return summary.runId !== undefined;
}

// Lists the session files of every omp profile on the machine in one round trip: `<sessions>/*/*.jsonl` under the
// default agent directory, `PI_CODING_AGENT_DIR`, `$XDG_DATA_HOME/omp` (POSIX), and each `profiles/<name>`, plus
// `*.jsonl` directly inside each of [sessionDirs] (omp's `--session-dir`). Newest first.
export async function listSessions(
  link: HostLink,
  probe: HostProbe,
  options: { sessionDirs?: readonly string[] } = {},
): Promise<SessionSummary[]> {
  const sessionDirs = options.sessionDirs ?? [];
  const marker = newMarker();
  // Paths and headers repeat across files. Keep the plain listing on older WebViews and hosts without gzip.
  const compress = typeof DecompressionStream === "function";
  const result = hostProbeIsWindows(probe)
    ? await runPowerShell(link, probe.commandShell, windowsSessionListScript(marker, sessionDirs, compress))
    : await runPosixScript(link, posixSessionListScript(marker, sessionDirs, compress));
  const payload = scriptResultPayload(result, marker);
  if (!payload.startsWith("!")) return parseSessionList(payload);
  // Compress the entire framed block: a failed awk must still be missing its end marker after decompression.
  const bytes = base64Decode(payload.slice(1)) as Uint8Array<ArrayBuffer>;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const stdout = await new Response(stream).text();
  return parseSessionList(scriptResultPayload({ ...result, stdout }, marker));
}

/**
 * Prints one `F<TAB>size<TAB>mtime<TAB>profile<TAB>path` record per file, then the first 16 KiB of every file under
 * `==> path <==` headers (one `head` for many files), and turns them into JSON lines with a single awk: the title slot,
 * the header, and the start of the first user message's text.
 */
export function posixSessionListScript(marker: string, sessionDirs: readonly string[], compress = false): string {
  const args = sessionDirs.map((d) => ` ${shQuote(d)}`).join("");
  return `m=${shQuote(marker)}\nset --${args}\n${posixListBody}${compress ? posixCompress : ""}\n`;
}

const posixCompress = script` | if command -v gzip >/dev/null && command -v base64 >/dev/null; then
  printf '\n%s:begin\n!' "$m"
  gzip -c | base64 && printf '\n%s:end\n' "$m"
else cat; fi`;

// /dev/null forces head's path banners even for a single file. End a prefix cut mid-line before the next root.
// Escape character by character: gsub replacement strings treat backslashes differently across awks.
// Keep the closing quote of the first text: even "" must stop the scan before the next message.
const posixListBody = script`LC_ALL=C; export LC_ALL
if stat -c %s / >/dev/null 2>&1; then gnu=1; else gnu=0; fi
seen='
'
root() {
  [ -d "$1" ] || return 0
  case $seen in *"
$1
"*) return 0 ;; esac
  seen="$seen$1
"
  if [ "$gnu" = 1 ]; then
    find "$1" -mindepth "$3" -maxdepth "$3" -name '*.jsonl' -type f -exec stat -c '%s %Y %n' {} + 2>/dev/null
  else
    find "$1" -mindepth "$3" -maxdepth "$3" -name '*.jsonl' -type f -exec stat -f '%z %m %N' {} + 2>/dev/null
  fi | while IFS= read -r rec; do
    size=\${rec%% *}; rest=\${rec#* }; mtime=\${rest%% *}; f=\${rest#* }
    printf 'F\t%s\t%s\t%s\t%s\n' "$size" "$mtime" "$2" "$f"
  done
  find "$1" -mindepth "$3" -maxdepth "$3" -name '*.jsonl' -type f -exec head -c 16384 /dev/null {} + 2>/dev/null
  printf '\n'
}
{
  cfg="$HOME/\${PI_CONFIG_DIR:-.omp}"
  root "$cfg/agent/sessions" "" 2
  if [ -n "\${PI_CODING_AGENT_DIR-}" ]; then root "$PI_CODING_AGENT_DIR/sessions" "" 2; fi
  if [ -n "\${XDG_DATA_HOME-}" ]; then root "$XDG_DATA_HOME/omp/sessions" "" 2; fi
  for p in "$cfg"/profiles/*; do [ -d "$p" ] && root "$p/agent/sessions" "\${p##*/}" 2; done
  if [ -n "\${XDG_DATA_HOME-}" ]; then
    for p in "$XDG_DATA_HOME"/omp/profiles/*; do [ -d "$p" ] && root "$p/sessions" "\${p##*/}" 2; done
  fi
  for d in "$@"; do root "$d" "" 1; done
} | awk -v m="$m" '
function esc(s,   out, i, n, c) {
  out = ""; n = length(s)
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1)
    if (c == "\\" || c == "\"") out = out "\\" c
    else if (c == "\t") out = out "\\t"
    else if (c >= " ") out = out c
  }
  return out
}
function str(s) { return s == "" ? "null" : "\"" esc(s) "\"" }
function num(s) { return s ~ /^[0-9]+$/ ? s : "0" }
function flush() {
  if (cur != "" && (cur in size))
    printf "{\"path\":%s,\"size\":%s,\"mtime\":%s,\"profile\":%s,\"title\":%s,\"header\":%s,\"first\":%s}\n", str(cur), num(size[cur]), num(mtime[cur]), str(prof[cur]), str(slot), str(header), str(first)
  cur = ""
}
BEGIN { printf "\n%s:begin\n", m }
/^F\t/ {
  split($0, a, "\t")
  p = substr($0, length(a[2]) + length(a[3]) + length(a[4]) + 6)
  size[p] = a[2]; mtime[p] = a[3]; prof[p] = a[4]
  next
}
/^==> .* <==$/ {
  flush()
  cur = substr($0, 5, length($0) - 8); n = 0; slot = ""; header = ""; first = ""
  next
}
cur == "" || $0 == "" { next }
{
  n++
  if (n == 1 && index($0, "{\"type\":\"title\"") == 1) {
    slot = $0
    sub(/(,"updatedAt":"[0-9T:.Z-]+")?,"pad":" *"}\r?$/, "}", slot)
    next
  }
  if (header == "") { header = $0; next }
  if (first == "" && index($0, "{\"type\":\"message\"") == 1 && (u = index($0, "\"message\":{\"role\":\"user\"")) > 0) {
    rest = substr($0, u)
    if (match(rest, /"(content|text)":"/)) {
      first = substr(rest, RSTART + RLENGTH, 1024)
      if (match(first, /^([^"\\]|\\.)*"/)) first = substr(first, 1, RLENGTH)
    }
  }
}
END { flush(); printf "%s:end\n", m }'`;

/**
 * Windows PowerShell equivalent of [posixSessionListScript]: reads up to 16 KiB of each file with `ReadWrite, Delete`
 * sharing, so files omp is writing stay readable.
 */
export function windowsSessionListScript(marker: string, sessionDirs: readonly string[], compress = false): string {
  const args = sessionDirs.map(psQuote).join(", ");
  const body = compress ? windowsListBody + windowsCompress : windowsListBody;
  return `$m = ${psQuote(marker)}\n$extra = @(${args})\n${body}[Console]::Out.Write($block)\n`;
}

const windowsCompress = script`if ($block.Length -gt 1024) {
  $s = [IO.MemoryStream]::new()
  $g = [IO.Compression.GZipStream]::new($s, [IO.Compression.CompressionMode]::Compress)
  $b = [Text.Encoding]::UTF8.GetBytes($block)
  $g.Write($b, 0, $b.Length)
  $g.Dispose()
  $block = "\`n$m\`:begin\`n!" + [Convert]::ToBase64String($s.ToArray()) + "\`n$m\`:end\`n"
}
`;

const windowsListBody = script`$roots = New-Object System.Collections.Generic.List[object]
function Add-Root([string]$Dir, $ProfileName, [int]$Depth) {
  if (-not $Dir -or -not (Test-Path -LiteralPath $Dir -PathType Container)) { return }
  $full = (Resolve-Path -LiteralPath $Dir).ProviderPath
  foreach ($r in $roots) { if ($r.Dir -eq $full) { return } }
  $roots.Add([pscustomobject]@{ Dir = $full; ProfileName = $ProfileName; Depth = $Depth })
}
$cfgName = '.omp'
if ($env:PI_CONFIG_DIR) { $cfgName = $env:PI_CONFIG_DIR }
$cfg = Join-Path $env:USERPROFILE $cfgName
Add-Root (Join-Path $cfg 'agent\sessions') $null 2
if ($env:PI_CODING_AGENT_DIR) { Add-Root (Join-Path $env:PI_CODING_AGENT_DIR 'sessions') $null 2 }
$profiles = Join-Path $cfg 'profiles'
if (Test-Path -LiteralPath $profiles -PathType Container) {
  foreach ($p in Get-ChildItem -LiteralPath $profiles -Directory) { Add-Root (Join-Path $p.FullName 'agent\sessions') $p.Name 2 }
}
foreach ($d in $extra) { Add-Root $d $null 1 }
$buf = New-Object byte[] 16384
$out = New-Object System.Text.StringBuilder
foreach ($r in $roots) {
  if ($r.Depth -eq 2) { $dirs = @(Get-ChildItem -LiteralPath $r.Dir -Directory) } else { $dirs = @(Get-Item -LiteralPath $r.Dir) }
  foreach ($dir in $dirs) {
    foreach ($f in Get-ChildItem -LiteralPath $dir.FullName -Filter '*.jsonl' -File) {
      if (-not $f.Name.EndsWith('.jsonl')) { continue }
      $slot = $null; $header = $null; $first = $null
      try {
        $fs = [System.IO.File]::Open($f.FullName, 'Open', 'Read', 'ReadWrite, Delete')
        try { $n = $fs.Read($buf, 0, $buf.Length) } finally { $fs.Dispose() }
        $lines = [System.Text.Encoding]::UTF8.GetString($buf, 0, $n).Split([char]10)
        $next = 1
        if ($lines[0].StartsWith('{"type":"title"')) {
          if ($lines.Length -gt 1) { $header = $lines[1] }
          $slot = $lines[0] -creplace '(,"updatedAt":"[0-9T:.Z-]+")?,"pad":" *"}\r?$','}'
          $next = 2
        } else { $header = $lines[0] }
        for ($i = $next; $i -lt $lines.Length -and $null -eq $first; $i++) {
          $l = $lines[$i]
          $u = $l.IndexOf('"message":{"role":"user"', [System.StringComparison]::Ordinal)
          if (-not $l.StartsWith('{"type":"message"', [System.StringComparison]::Ordinal) -or $u -lt 0) { continue }
          $t = [regex]::Match($l.Substring($u), '"(content|text)":"')
          if ($t.Success) {
            $rest = $l.Substring($u + $t.Index + $t.Length)
            $first = $rest.Substring(0, [Math]::Min(1024, $rest.Length))
            $first = $first -creplace '^((?:[^"\\]|\\.)*").*','$1'
          }
        }
      } catch { $header = $null }
      $rec = [ordered]@{
        path = $f.FullName; size = $f.Length; mtime = [DateTimeOffset]::new($f.LastWriteTimeUtc).ToUnixTimeSeconds()
        profile = $r.ProfileName; title = $slot; header = $header; first = $first
      }
      [void]$out.Append((ConvertTo-OmpAscii (ConvertTo-Json -InputObject $rec -Compress))).Append("\`n")
    }
  }
}
$block = "\`n" + $m + ":begin\`n" + $out.ToString() + $m + ":end\`n"
`;

/**
 * Parses the JSON lines both listing scripts print. Files whose header is not a session header (being written, or not
 * a session) are skipped, as omp's own listing does.
 */
export function parseSessionList(payload: string): SessionSummary[] {
  const sessions: SessionSummary[] = [];
  for (const line of splitLines(payload)) {
    if (line === "") continue;
    const record = asJsonObject(JSON.parse(line), "session record");
    const header = jsonLine(optString(record, "header"));
    if (header === undefined || header["type"] !== "session") continue;
    const id = header["id"];
    if (typeof id !== "string") continue;
    // The slot, when there is one, holds the current title; files written before it existed keep the title in the
    // header. An empty title means none.
    const slot = jsonLine(optString(record, "title"));
    const slotValid = slot !== undefined && slot["type"] === "title" && typeof slot["title"] === "string";
    const slotTitle = slotValid ? slot["title"] : header["title"];
    const title = typeof slotTitle === "string" && slotTitle !== "" ? slotTitle : undefined;
    const source = slotValid ? slot["source"] : header["titleSource"];
    const created = header["timestamp"];
    const createdMs = typeof created === "string" ? Date.parse(created) : NaN;
    const version = header["version"];
    const parent = header["parentSession"];
    const cwd = header["cwd"];
    sessions.push({
      path: string(record, "path"),
      size: integer(record, "size"),
      modifiedMs: integer(record, "mtime") * 1000,
      profile: optString(record, "profile"),
      id,
      title,
      titleSource: title !== undefined && typeof source === "string" && source !== "" ? source : undefined,
      cwd: typeof cwd === "string" ? cwd : undefined,
      createdMs: Number.isNaN(createdMs) ? undefined : createdMs,
      parentSession: typeof parent === "string" ? parent : undefined,
      version: typeof version === "number" && Number.isInteger(version) ? version : undefined,
      firstMessage: firstMessage(optString(record, "first")),
    });
  }
  sessions.sort((a, b) => b.modifiedMs - a.modifiedMs);
  return sessions;
}

/** A session file line decoded as a JSON object, or undefined when it is missing or cut short. */
function jsonLine(line: string | undefined): JsonObject | undefined {
  if (line === undefined || line === "") return undefined;
  try {
    const value: unknown = JSON.parse(line);
    return isJsonObject(value) ? value : undefined;
  } catch (error) {
    // A header still being written, or a slot overwritten mid-read, is a partial line.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** Longest [SessionSummary.firstMessage]. */
export const firstMessageLength = 200;

/**
 * Decodes the escaped JSON text both scripts cut from the first user message (up to its closing quote, or wherever the
 * cut fell), collapses whitespace and caps it at [firstMessageLength].
 */
function firstMessage(escaped: string | undefined): string | undefined {
  if (escaped === undefined) return undefined;
  let end = escaped.length;
  for (let i = 0; i < escaped.length; i++) {
    const c = escaped[i];
    if (c === '"') {
      end = i;
      break;
    }
    if (c === "\\") i++;
  }
  // A cut inside an escape leaves `\` or a short `\u` sequence; drop characters until the rest decodes.
  let decoded = "";
  for (let cut = end; cut > end - 6 && cut >= 0; cut--) {
    const value = decodeJsonString(escaped.substring(0, cut));
    if (value !== undefined) {
      decoded = value;
      break;
    }
  }
  // U+FFFD: a multi-byte character the byte-bounded read cut in half.
  const collapsed = decoded.replaceAll("\uFFFD", "").replace(/\s+/g, " ").trim();
  if (collapsed === "") return undefined;
  return Array.from(collapsed).slice(0, firstMessageLength).join("");
}

function decodeJsonString(escaped: string): string | undefined {
  try {
    return JSON.parse(`"${escaped}"`) as string;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
