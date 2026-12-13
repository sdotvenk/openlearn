import { copyFile, mkdir, readdir, stat, utimes } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { IMAGE_EXTENSIONS, MATERIAL_EXTENSIONS, MAX_MATERIAL_BYTES, MAX_MATERIAL_FILES } from "../materials.js";
import type { SyncResult } from "./store.js";

export const LABEL = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SKIP_DIRS = new Set([".git", "node_modules", ".Trash", "$RECYCLE.BIN"]);

export function labelFor(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "folder";
}

async function walk(dir: string, found: string[], depth: number): Promise<void> {
  if (depth > 8 || found.length >= MAX_MATERIAL_FILES) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, found, depth + 1);
    else if (entry.isFile()) {
      const extension = extname(entry.name).toLowerCase();
      if (MATERIAL_EXTENSIONS.has(extension) || IMAGE_EXTENSIONS.has(extension) || extension === ".one") found.push(path);
    }
  }
}

export async function mirrorFolder(source: string, destination: string, now = new Date()): Promise<SyncResult> {
  const info = await stat(source).catch(() => null);
  if (!info?.isDirectory()) return { at: now.toISOString(), ok: false, added: 0, updated: 0, skipped: 0, notes: [`${source} is not a folder this computer can read. If it lives in Drive or OneDrive, make sure the folder is available offline.`] };
  const files: string[] = [];
  await walk(source, files, 0);
  const result: SyncResult = { at: now.toISOString(), ok: true, added: 0, updated: 0, skipped: 0, notes: [] };
  for (const file of files) {
    const from = await stat(file).catch(() => null);
    if (!from) continue;
    if (from.size > MAX_MATERIAL_BYTES) {
      result.skipped += 1;
      result.notes.push(`${relative(source, file)} is larger than the material limit.`);
      continue;
    }
    const target = join(destination, relative(source, file));
    const existing = await stat(target).catch(() => null);
    if (existing && existing.size === from.size && Math.abs(existing.mtimeMs - from.mtimeMs) < 1000) continue;
    await mkdir(join(target, ".."), { recursive: true });
    await copyFile(file, target);
    await utimes(target, from.atime, from.mtime);
    if (existing) result.updated += 1;
    else result.added += 1;
  }
  if (files.length >= MAX_MATERIAL_FILES) result.notes.push(`Stopped at ${MAX_MATERIAL_FILES} files.`);
  return result;
}
