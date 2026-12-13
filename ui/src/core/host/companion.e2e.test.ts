import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localLink, useCore } from "../../test/core";
import { followScript } from "../channel/follow";
import { logScript } from "../channel/log_script";
import type { BridgeLink } from "../transport/bridge_link";
import { uploadCompanion } from "./companion";

useCore();

const sha256 = (content: Uint8Array | string): string => createHash("sha256").update(content).digest("hex");

let temp: string;
let link: BridgeLink;

beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), "companion's $dir-"));
  link = localLink({ HOME: temp });
});

afterEach(async () => {
  await link.close();
  rmSync(temp, { recursive: true, force: true });
});

test("the companion and scripts land at content-addressed paths, kept when intact, replaced when not", async () => {
  const bytes = new TextEncoder().encode("export default function () {}\n");
  const paths = await uploadCompanion(link, { ompVersion: "18.3.1", bytes });
  const path = paths.companion;
  const dir = `${temp}/.ompanion/companion/18.3.1`;
  expect(path).toBe(`${dir}/${sha256(bytes)}.js`);
  expect(new Uint8Array(readFileSync(path))).toEqual(bytes);
  expect(paths.log).toBe(`${dir}/log.${sha256(logScript)}.js`);
  expect(readFileSync(paths.log, "utf8")).toBe(logScript);
  expect(paths.follow).toBe(`${dir}/follow.${sha256(followScript)}.js`);
  expect(readFileSync(paths.follow, "utf8")).toBe(followScript);

  utimesSync(path, new Date(2020, 0, 1), new Date(2020, 0, 1));
  expect((await uploadCompanion(link, { ompVersion: "18.3.1", bytes })).companion).toBe(path);
  // An intact copy is not uploaded again.
  expect(statSync(path).mtime.getFullYear()).toBe(2020);

  writeFileSync(path, new Uint8Array(bytes.length).fill(0x20));
  expect((await uploadCompanion(link, { ompVersion: "18.3.1", bytes })).companion).toBe(path);
  // A corrupt copy of the same size is replaced.
  expect(new Uint8Array(readFileSync(path))).toEqual(bytes);
  // No temporary file is left behind.
  expect(readdirSync(dir)).toHaveLength(3);
});

test("a remote reconnect repairs only missing or damaged assets without downloading any of them", async () => {
  const bunPath = join(temp, "bun's $runtime");
  symlinkSync(process.execPath, bunPath);
  const remote = { os: "linux", commandShell: "posix", bunPath } as const;
  const options = { ompVersion: "18.3.1", bytes: new TextEncoder().encode("export default {}\n"), remote };
  const files = await link.files();
  link.files = async () => files;
  files.read = async (path) => {
    throw new Error(`unexpected download: ${path}`);
  };
  const paths = await uploadCompanion(link, options);
  const old = new Date(2020, 0, 1);
  for (const path of Object.values(paths)) utimesSync(path, old, old);
  expect(await uploadCompanion(link, options)).toEqual(paths);
  for (const path of Object.values(paths)) expect(statSync(path).mtime.getFullYear()).toBe(2020);

  writeFileSync(paths.log, new Uint8Array(statSync(paths.log).size));
  rmSync(paths.follow);
  expect(await uploadCompanion(link, options)).toEqual(paths);
  expect(statSync(paths.companion).mtime.getFullYear()).toBe(2020);
  expect(readFileSync(paths.log, "utf8")).toBe(logScript);
  expect(readFileSync(paths.follow, "utf8")).toBe(followScript);
});

test("an unavailable remote verifier falls back to checking file contents, not size alone", async () => {
  const options = { ompVersion: "18.3.1", bytes: new TextEncoder().encode("export default {}\n") };
  const paths = await uploadCompanion(link, options);
  writeFileSync(paths.companion, new Uint8Array(options.bytes.length));
  const old = new Date(2020, 0, 1);
  utimesSync(paths.log, old, old);
  await uploadCompanion(link, {
    ...options,
    remote: { os: "linux", commandShell: "posix", bunPath: join(temp, "missing") },
  });
  expect(new Uint8Array(readFileSync(paths.companion))).toEqual(options.bytes);
  expect(statSync(paths.log).mtime.getFullYear()).toBe(2020);
});
