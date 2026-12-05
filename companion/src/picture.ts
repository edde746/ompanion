import * as os from "node:os";
import * as path from "node:path";

/**
 * A form's pictures as omp's TUI loaded them up to 19.1 (`@oh-my-pi/pi-tui/media`): omp 19.2.0 made its loader
 * private to the TUI, so the companion carries its own and loads pictures the same way on every omp.
 */

/** A picture's bytes and MIME type: a raster (`image/png`, `image/jpeg`, `image/gif`, `image/webp`) or an SVG. */
export interface Picture {
	bytes: Uint8Array;
	mime: string;
}

/** Largest picture loaded: each travels to the app inside the `form` request. */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
/** Longest a remote picture may take to arrive. */
const FETCH_TIMEOUT_MS = 10_000;
const SVG_MIME = "image/svg+xml";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/**
 * Loads an `<img src>`: an `http(s):` URL, a `data:` URI (base64 or percent-encoded), a `file:` URL, or a path
 * (`~/`-relative, absolute, or relative to `cwd`).
 *
 * @throws Error when the source cannot be read, is larger than 10 MiB, times out, or is not a PNG, JPEG, GIF, WebP or
 * SVG image.
 */
export async function loadPicture(src: string, options: { cwd: string; signal?: AbortSignal }): Promise<Picture> {
	const bytes = await readSource(src, options);
	if (bytes.byteLength > MAX_PICTURE_BYTES) throw new Error(`larger than ${MAX_PICTURE_BYTES >> 20} MiB`);
	const mime = rasterMime(bytes);
	if (mime) return { bytes, mime };
	if (/<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 4096)))) {
		return svgPicture(new TextDecoder().decode(bytes));
	}
	throw new Error("not a PNG, JPEG, GIF, WebP or SVG image");
}

/**
 * An `<svg>` as a standalone picture: the SVG namespace added when missing, and a drawing sized only by its `viewBox`
 * given that size as `width`/`height`, since renderers drop a drawing without one.
 */
export function svgPicture(markup: string): Picture {
	const open = /<svg\b[^>]*>/i.exec(markup)?.[0];
	if (!open) return { bytes: new TextEncoder().encode(markup), mime: SVG_MIME };
	const added: string[] = [];
	if (!/\bxmlns\s*=/i.test(open)) added.push(`xmlns="${SVG_NAMESPACE}"`);
	const box = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(open);
	if (box && !/\swidth\s*=/i.test(open) && !/\sheight\s*=/i.test(open)) {
		added.push(`width="${box[1]}"`, `height="${box[2]}"`);
	}
	const sized = added.length > 0 ? markup.replace(/<svg\b/i, `<svg ${added.join(" ")}`) : markup;
	return { bytes: new TextEncoder().encode(sized), mime: SVG_MIME };
}

/** The raster format `bytes` start with, by its signature. */
function rasterMime(bytes: Uint8Array): string | undefined {
	const starts = (offset: number, signature: readonly number[]): boolean =>
		signature.every((byte, index) => bytes[offset + index] === byte);
	if (starts(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
	if (starts(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
	if (starts(0, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
	if (starts(0, [0x52, 0x49, 0x46, 0x46]) && starts(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
	return undefined;
}

async function readSource(src: string, options: { cwd: string; signal?: AbortSignal }): Promise<Uint8Array> {
	if (/^data:/i.test(src)) return decodeDataUri(src);
	if (/^https?:\/\//i.test(src)) {
		const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
		const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
		const response = await fetch(src, { signal });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const declared = Number(response.headers.get("content-length") ?? 0);
		if (declared > MAX_PICTURE_BYTES) throw new Error(`larger than ${MAX_PICTURE_BYTES >> 20} MiB`);
		return new Uint8Array(await response.arrayBuffer());
	}
	const file = Bun.file(picturePath(src, options.cwd));
	if (file.size > MAX_PICTURE_BYTES) throw new Error(`larger than ${MAX_PICTURE_BYTES >> 20} MiB`);
	return new Uint8Array(await file.arrayBuffer());
}

/** The local file `src` names: a `file:` URL, or a path (`~/`-relative, absolute, or relative to `cwd`). */
function picturePath(src: string, cwd: string): string {
	if (/^file:/i.test(src)) return Bun.fileURLToPath(src);
	if (src === "~" || src.startsWith("~/")) return path.join(os.homedir(), src.slice(1));
	return path.resolve(cwd, src);
}

/** The payload of a `data:` URI: base64 when marked so, else percent-encoded text. */
function decodeDataUri(uri: string): Uint8Array {
	const comma = uri.indexOf(",");
	if (comma === -1) throw new Error("malformed data: URI");
	const header = uri.slice(5, comma);
	const payload = uri.slice(comma + 1);
	if (/;base64$/i.test(header)) return Uint8Array.fromBase64(payload.replace(/\s+/g, ""));
	return new TextEncoder().encode(decodeURIComponent(payload));
}
