// Port of packages/omp_core/lib/src/host/companion.dart.
import { followScript } from "../channel/follow";
import { logScript } from "../channel/log_script";
import type { HostLink } from "../transport/host_link";
import { sha256Hex } from "../util/sha256";
import type { HostProbe } from "./probe";
import {
  appDirName,
  ensureAppDir,
  hostPath,
  newMarker,
  psQuote,
  runPosixScript,
  runPowerShell,
  shQuote,
} from "./scripts";
import { writePart } from "./upload";

type Remote = Pick<HostProbe, "os" | "commandShell" | "bunPath">;

interface Asset {
  readonly stem: string;
  readonly digest: string;
  readonly content: Uint8Array;
}

function asset(prefix: string, content: Uint8Array): Asset {
  const digest = sha256Hex(content);
  return { stem: prefix + digest, digest, content };
}

/**
 * The probe found a Bun runtime even on machines without a checksum utility (often omp itself). Check all three
 * files in one exec. Only generated names and sizes go into the JS; the directory is a separate argument. If the
 * runtime fails or its reply is unreadable, fall back to checking the bytes over SFTP.
 */
async function verifyRemote(
  link: HostLink,
  remote: Remote,
  dir: string,
  assets: Asset[],
): Promise<string | undefined> {
  if (remote.bunPath === undefined) return undefined;
  const marker = newMarker();
  const checks = assets.map(({ stem, content }) => `['${stem}',${content.length}]`);
  const js = `let hits=''
for(const [stem,size] of [${checks.join(",")}]) {
  const file=Bun.file(process.argv[1]+'/'+stem+'.js')
  hits+=await file.exists() && file.size===size &&
    stem.endsWith(Bun.SHA256.hash(await file.arrayBuffer(),'hex')) ? '1' : '0'
}
console.log('${marker}'+hits)`;
  const windows = remote.os === "windows";
  const quote = windows ? psQuote : shQuote;
  const command = `${quote(remote.bunPath)} -e ${quote(js)} ${quote(hostPath(dir))}`;
  const result = windows
    ? await runPowerShell(link, remote.commandShell, `$env:BUN_BE_BUN='1'\n& ${command}\nexit $LASTEXITCODE`)
    : await runPosixScript(link, `BUN_BE_BUN=1 exec ${command}\n`);
  if (result.exit.code !== 0) return undefined;
  return new RegExp(`^${marker}([01]{3})$`, "m").exec(result.stdout)?.[1];
}

/**
 * Puts the companion extension at `~/.ompanion/companion/<ompVersion>/<sha256>.js`, and [logScript] and [followScript]
 * next to it at `log.<sha256>.js` and `follow.<sha256>.js`, and returns their host-native paths: the companion's is
 * the value for omp's `-e`. The directory sits outside omp's extension discovery roots, so the user's TUI never loads
 * any of them. A file already there with the same content is left alone; a partial or corrupt one is replaced.
 * Uploads go to a temporary name first, so a final path only ever holds a complete file.
 */
export async function uploadCompanion(
  link: HostLink,
  options: { ompVersion: string; bytes: Uint8Array; remote?: Remote },
): Promise<{ companion: string; log: string; follow: string }> {
  const { ompVersion } = options;
  if (!/^[0-9A-Za-z.+-]+$/.test(ompVersion)) {
    throw new RangeError(`Invalid argument (ompVersion): not a version: ${JSON.stringify(ompVersion)}`);
  }
  const encoder = new TextEncoder();
  const companion = asset("", options.bytes);
  const log = asset("log.", encoder.encode(logScript));
  const follow = asset("follow.", encoder.encode(followScript));
  const files = await link.files();
  try {
    const subdir = `companion/${ompVersion}`;
    let dir: string;
    let hits: string | undefined;
    if (options.remote !== undefined) {
      // SFTP's home can be the resolved path of the shell's $HOME.
      dir = `${await files.home()}/${appDirName}/${subdir}`;
      hits = await verifyRemote(link, options.remote, dir, [companion, log, follow]);
      if (hits !== "111") await ensureAppDir(files, subdir);
    } else {
      dir = await ensureAppDir(files, subdir);
    }
    const put = async ({ stem, content, digest }: Asset, index: number): Promise<string> => {
      const path = `${dir}/${stem}.js`;
      if (hits?.[index] === "1") return hostPath(path);
      const existing = await files.stat(path);
      if (hits === undefined && existing !== null && existing.size === content.length) {
        if (sha256Hex(await files.read(path)) === digest) return hostPath(path);
      }
      const temp = `${dir}/${stem}.${newMarker()}.part`;
      const bun = hits !== undefined && options.remote?.os !== "windows" ? options.remote?.bunPath : undefined;
      await writePart(link, files, temp, content, bun);
      if (existing !== null) await files.remove(path);
      await files.rename(temp, path);
      return hostPath(path);
    };
    return { companion: await put(companion, 0), log: await put(log, 1), follow: await put(follow, 2) };
  } finally {
    await files.close();
  }
}
