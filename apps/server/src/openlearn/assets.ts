import { lstat, readFile, realpath } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";

const ASSET_FOLDERS = ["materials", "textbook", "notes", "slides"];
export const MAX_ASSET_BYTES = 16 * 1024 * 1024;
export const ASSET_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
};

export async function readStudioAsset(root: string, path: string): Promise<{ bytes: Buffer; type: string }> {
  const trimmed = path.trim().replace(/^\.\//, "");
  if (!trimmed || trimmed.includes("\0") || isAbsolute(trimmed) || trimmed.includes("\\")) throw new Error("Give a workspace-relative path, such as materials/books/figures/cell.png.");
  const type = ASSET_TYPES[extname(trimmed).toLowerCase()];
  if (!type) throw new Error("Only pictures (PNG, JPEG, GIF, WebP, SVG) and sound (MP3, M4A, OGG, WAV, WebM) can be shown in the book.");
  const top = trimmed.split("/")[0] ?? "";
  if (!ASSET_FOLDERS.includes(top)) throw new Error(`Book pictures and sound must come from ${ASSET_FOLDERS.map((folder) => `${folder}/`).join(", ")}.`);
  const realRoot = await realpath(root);
  const absolute = resolve(realRoot, trimmed);
  const inside = relative(realRoot, absolute);
  if (inside.startsWith("..") || isAbsolute(inside)) throw new Error("That path is outside the course.");
  const real = await realpath(absolute).catch(() => null);
  if (!real) throw new Error(`${trimmed} does not exist.`);
  const realInside = relative(realRoot, real);
  if (realInside.startsWith("..") || isAbsolute(realInside)) throw new Error("That file links outside the course.");
  const info = await lstat(real);
  if (!info.isFile()) throw new Error(`${trimmed} is not a file.`);
  if (info.size > MAX_ASSET_BYTES) throw new Error(`${trimmed} is larger than 16 MB.`);
  return { bytes: await readFile(real), type };
}
