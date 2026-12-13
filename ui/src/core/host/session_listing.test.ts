import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionFile } from "../../test/host_fixtures";
import { encodePowerShell, newMarker, powershellPreamble, scriptResultPayload } from "./scripts";
import { parseSessionList, posixSessionListScript, windowsSessionListScript } from "./session_listing";

const pwsh = Bun.which("pwsh");

for (const windows of [false, true]) {
  const shell = windows ? "PowerShell" : "POSIX";
  test.skipIf(windows && !pwsh)(`${shell} sends the title and first text without padding or later parts`, () => {
    const root = mkdtempSync(join(tmpdir(), "listing-"));
    const marker = newMarker();
    const env = {
      ...process.env,
      HOME: root,
      USERPROFILE: root,
      XDG_DATA_HOME: "",
      PI_CODING_AGENT_DIR: "",
      PI_CONFIG_DIR: "",
    };
    function listing(compress: boolean) {
      const script = windows
        ? powershellPreamble + windowsSessionListScript(marker, [root], compress)
        : posixSessionListScript(marker, [root], compress);
      const result = windows
        ? Bun.spawnSync([pwsh!, "-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShell(script)], { env })
        : Bun.spawnSync(["sh", "-s"], { env, stdin: Buffer.from(script) });
      const stderr = result.stderr.toString();
      expect(result.exitCode, stderr).toBe(0);
      const block = { stdout: result.stdout.toString(), stderr, exit: { code: result.exitCode } };
      return scriptResultPayload(block, marker);
    }
    try {
      const title = '文 "quoted" 𐍈\\';
      const user = [
        { type: "text", text: title },
        { type: "image", data: "unrelated".repeat(200) },
      ];
      writeFileSync(join(root, "parts.jsonl"), sessionFile({ id: "parts", title, source: "user", user }));
      // A byte or code-unit limit can leave only part of a JSON escape.
      const cut = " ".repeat(1017) + "tail\u0001";
      writeFileSync(join(root, "cut.jsonl"), sessionFile({ id: "cut", user: cut }));
      const next = '{"type":"message","message":{"role":"user","content":"second"}}\n';
      writeFileSync(join(root, "empty.jsonl"), sessionFile({ id: "empty", user: "" }) + next);
      const plain = listing(false);
      expect(plain).not.toContain("unrelated");
      expect(plain).not.toContain('\\"pad\\":\\" ');
      const parsed = new Map(parseSessionList(plain).map((s) => [s.id, s]));
      expect(parsed.get("parts")).toMatchObject({ title, titleSource: "user", firstMessage: title });
      expect(parsed.get("cut")?.firstMessage).toBe("tail");
      expect(parsed.get("empty")).toMatchObject({ firstMessage: undefined });
      if (windows || (Bun.which("gzip") && Bun.which("base64"))) {
        const compressed = listing(true);
        expect(compressed.startsWith("!")).toBe(true);
        const stdout = Buffer.from(Bun.gunzipSync(Buffer.from(compressed.slice(1), "base64"))).toString();
        const inflated = scriptResultPayload({ stdout, stderr: "", exit: { code: 0 } }, marker);
        expect(inflated.split("\n").sort()).toEqual(plain.split("\n").sort());
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
}
