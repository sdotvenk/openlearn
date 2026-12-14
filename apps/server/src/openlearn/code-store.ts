import { z } from "zod";
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { listActivities } from "./activities.js";
import { FILE_TYPES, pdfPageCount, pdfPagePng } from "./library.js";

export const CODE_DIR = "work";
const SKIP = new Set(["node_modules", ".git", "__pycache__", ".venv", "venv", "dist", "build", "target", ".pytest_cache", ".mypy_cache"]);
const MAX_FILES = 600;
const MAX_FILE_BYTES = 400 * 1024;
const HIDDEN = new Set([".class", ".o", ".so", ".dll", ".exe", ".pyc", ".jar", ".wasm", ".DS_Store"]);
const IMAGES = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);
const OTHER = new Set([".zip", ".gz", ".tar", ".docx", ".pptx", ".xlsx", ".mp3", ".mp4", ".wav", ".mov"]);
const MAX_ASSET_BYTES = 32 * 1024 * 1024;

export type CodeKind = "text" | "pdf" | "image" | "notebook" | "other";

export function codeKind(path: string): CodeKind {
  const extension = extname(path).toLowerCase();
  if (extension === ".pdf") return "pdf";
  if (extension === ".ipynb") return "notebook";
  if (IMAGES.has(extension)) return "image";
  if (OTHER.has(extension)) return "other";
  return "text";
}

export type CodeFile = { path: string; size: number; kind: CodeKind };
export type CodeTest = { partId: string; title: string; command: string };
export type CodeProject = { folder: string; title: string; activityId?: string; tests: CodeTest[]; files: CodeFile[] };

function plainPath(path: string, kind: CodeKind = "text"): string {
  const trimmed = path.trim().replace(/^\.\//, "");
  if (!trimmed || trimmed.includes("\0") || trimmed.includes("\\") || isAbsolute(trimmed) || trimmed.split("/").some((part) => part === ".." || part === "")) throw new Error("Give a plain path inside work/, such as work/hw3/solution.py.");
  if (!trimmed.startsWith(`${CODE_DIR}/`)) throw new Error("Code files live under work/.");
  if (HIDDEN.has(extname(trimmed).toLowerCase()) || codeKind(trimmed) !== kind) throw new Error(kind === "text" ? "That file is not text." : `That file is not ${kind === "pdf" ? "a PDF" : kind === "notebook" ? "a notebook" : "an image"}.`);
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
    else if (entry.isFile() && !HIDDEN.has(extname(entry.name).toLowerCase())) {
      const info = await lstat(join(root, ...path.split("/")));
      out.push({ path, size: info.size, kind: codeKind(path) });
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

async function readBytes(root: string, path: string, kind: CodeKind): Promise<{ path: string; bytes: Uint8Array }> {
  const clean = plainPath(path, kind);
  const target = await inside(root, clean);
  const info = await lstat(target);
  if (!info.isFile()) throw new Error(`${clean} is not a file.`);
  if (info.size > MAX_ASSET_BYTES) throw new Error(`${clean} is larger than 32 MB.`);
  return { path: clean, bytes: new Uint8Array(await readFile(target)) };
}

export async function codeImage(root: string, path: string): Promise<{ bytes: Uint8Array; type: string }> {
  const file = await readBytes(root, path, "image");
  const extension = extname(file.path).toLowerCase();
  return { bytes: file.bytes, type: extension === ".svg" ? "image/svg+xml" : FILE_TYPES[extension] ?? "application/octet-stream" };
}

export async function codePdf(root: string, path: string): Promise<{ path: string; pages: number }> {
  const file = await readBytes(root, path, "pdf");
  return { path: file.path, pages: await pdfPageCount(file.bytes) };
}

export async function codePdfPage(root: string, path: string, page: number): Promise<Uint8Array> {
  const file = await readBytes(root, path, "pdf");
  return pdfPagePng(file.bytes, file.path, page);
}

const MAX_OUTPUT_TEXT = 20_000;
const MAX_NOTEBOOK_IMAGE = 4 * 1024 * 1024;
const NOTEBOOK_IMAGES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const multiline = z.union([z.string(), z.array(z.string())]).transform((value) => (Array.isArray(value) ? value.join("") : value));
const outputSchema = z.object({
  output_type: z.string(),
  text: multiline.optional(),
  name: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  ename: z.string().optional(),
  evalue: z.string().optional(),
  traceback: z.array(z.string()).optional(),
}).passthrough();
const cellSchema = z.object({ cell_type: z.string(), source: multiline.default(""), execution_count: z.number().nullable().optional(), outputs: z.array(outputSchema).default([]) }).passthrough();
const notebookSchema = z.object({
  cells: z.array(cellSchema),
  metadata: z.object({
    kernelspec: z.object({ display_name: z.string().optional(), name: z.string().optional(), language: z.string().optional() }).passthrough().optional(),
    language_info: z.object({ name: z.string().optional() }).passthrough().optional(),
  }).passthrough().default({}),
}).passthrough();

export type NotebookOutput = { type: "text"; text: string; stream?: string } | { type: "error"; text: string } | { type: "image"; mime: string; data: string };
export type NotebookCell = { kind: "code" | "markdown" | "raw"; source: string; count?: number; outputs: NotebookOutput[] };
export type Notebook = { path: string; language: string; kernel?: string; cells: NotebookCell[] };

function clip(text: string): string {
  const plain = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
  return plain.length > MAX_OUTPUT_TEXT ? `${plain.slice(0, MAX_OUTPUT_TEXT)}\n…` : plain;
}

function dataText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) return value.join("");
  return undefined;
}

function notebookOutput(output: z.infer<typeof outputSchema>): NotebookOutput | null {
  if (output.output_type === "stream") return { type: "text", text: clip(output.text ?? ""), stream: output.name };
  if (output.output_type === "error") return { type: "error", text: clip([...(output.traceback ?? [`${output.ename ?? "Error"}: ${output.evalue ?? ""}`])].join("\n")) };
  const data = output.data ?? {};
  for (const mime of NOTEBOOK_IMAGES) {
    const image = dataText(data[mime])?.replace(/\s+/g, "");
    if (image && image.length <= MAX_NOTEBOOK_IMAGE && /^[A-Za-z0-9+/=]+$/.test(image)) return { type: "image", mime, data: image };
  }
  const text = dataText(data["text/plain"]);
  return text ? { type: "text", text: clip(text) } : null;
}

export async function codeNotebook(root: string, path: string): Promise<Notebook> {
  const file = await readBytes(root, path, "notebook");
  let raw: unknown = null;
  try { raw = JSON.parse(new TextDecoder().decode(file.bytes)); } catch { raw = null; }
  const parsed = notebookSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`${file.path} is not a Jupyter notebook.`);
  const meta = parsed.data.metadata;
  return {
    path: file.path,
    language: meta.language_info?.name ?? meta.kernelspec?.language ?? "python",
    ...(meta.kernelspec?.display_name ?? meta.kernelspec?.name ? { kernel: meta.kernelspec?.display_name ?? meta.kernelspec?.name } : {}),
    cells: parsed.data.cells.map((cell) => ({
      kind: cell.cell_type === "markdown" ? "markdown" : cell.cell_type === "code" ? "code" : "raw",
      source: cell.source,
      ...(typeof cell.execution_count === "number" ? { count: cell.execution_count } : {}),
      outputs: cell.cell_type === "code" ? cell.outputs.flatMap((output) => notebookOutput(output) ?? []) : [],
    })),
  };
}
