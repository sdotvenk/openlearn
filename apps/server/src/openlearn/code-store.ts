import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { listActivities } from "./activities.js";

export const CODE_DIR = "work";
const SKIP = new Set(["node_modules", ".git", "__pycache__", ".venv", "venv", "dist", "build", "target", ".pytest_cache", ".mypy_cache"]);
const MAX_FILES = 600;
const MAX_FILE_BYTES = 400 * 1024;
const BINARY = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".zip", ".gz", ".class", ".o", ".so", ".dll", ".exe", ".pyc", ".jar", ".wasm"]);

export type CodeFile = { path: string; size: number };
export type CodeTest = { partId: string; title: string; command: string };
export type CodeProject = { folder: string; title: string; activityId?: string; tests: CodeTest[]; files: CodeFile[] };

function plainPath(path: string): string {
  const trimmed = path.trim().replace(/^\.\//, "");
  if (!trimmed || trimmed.includes("\0") || trimmed.includes("\\") || isAbsolute(trimmed) || trimmed.split("/").some((part) => part === ".." || part === "")) throw new Error("Give a plain path inside work/, such as work/hw3/solution.py.");
  if (!trimmed.startsWith(`${CODE_DIR}/`)) throw new Error("Code files live under work/.");
  if (BINARY.has(extname(trimmed).toLowerCase())) throw new Error("That file is not text.");
  return trimmed;
}

async function inside(root: string, path: string): Promise<string> {
  const realRoot = await realpath(root);
  const target = resolve(realRoot, ...path.split("/"));
  const parent = await realpath(dirname(target)).catch(() => null);
  const check = parent ?? realRoot;
  const within = relative(realRoot, check);
  if (within.startsWith("..") || isAbsolute(within)) throw new Error("That path is outside the course.");
  const existing = await lstat(target).catch(() => null);
  if (existing?.isSymbolicLink()) throw new Error("That file is a link.");
  return target;
}

async function walk(root: string, folder: string, out: CodeFile[]): Promise<void> {
  if (out.length >= MAX_FILES) return;
  const entries = await readdir(join(root, ...folder.split("/")), { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }))) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) await walk(root, path, out);
    else if (entry.isFile() && !BINARY.has(extname(entry.name).toLowerCase())) {
      const info = await lstat(join(root, ...path.split("/")));
      out.push({ path, size: info.size });
    }
    if (out.length >= MAX_FILES) return;
  }
}

export async function listCode(root: string): Promise<CodeProject[]> {
  const folders = (await readdir(join(root, CODE_DIR), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort();
  const { activities } = await listActivities(root).catch(() => ({ activities: [] }));
  const projects: CodeProject[] = [];
  for (const name of folders) {
    const files: CodeFile[] = [];
    await walk(root, `${CODE_DIR}/${name}`, files);
    if (name === "uploads" || !files.length) continue;
    const activity = activities.find((entry) => entry.id === name);
    const tests = activity ? activity.parts.flatMap((part) => (part.check.kind === "tests" ? [{ partId: part.id, title: part.prompt.split("\n")[0].slice(0, 80), command: part.check.command.join(" ") }] : [])) : [];
    projects.push({ folder: `${CODE_DIR}/${name}`, title: activity?.title ?? name, ...(activity ? { activityId: activity.id } : {}), tests, files });
  }
  return projects;
}

export async function readCode(root: string, path: string): Promise<{ path: string; content: string }> {
  const clean = plainPath(path);
  const target = await inside(root, clean);
  const info = await lstat(target);
  if (!info.isFile()) throw new Error(`${clean} is not a file.`);
  if (info.size > MAX_FILE_BYTES) throw new Error(`${clean} is larger than 400 KB.`);
  return { path: clean, content: await readFile(target, "utf8") };
}

export async function writeCode(root: string, path: string, content: string): Promise<{ path: string; size: number }> {
  const clean = plainPath(path);
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new Error("Files can be at most 400 KB.");
  const target = await inside(root, clean);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
  return { path: clean, size: Buffer.byteLength(content) };
}
