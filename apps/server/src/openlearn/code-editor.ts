import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { approveCommand, isCommandApproved } from "./activities.js";
import { CODE_DIR } from "./code-store.js";
import { OPENLEARN_DIR } from "./course.js";

const EDITOR_FILE = join(OPENLEARN_DIR, "editor.json");

export const editorCommandSchema = z.array(z.string().min(1).max(400).refine((part) => !part.includes("\0"), "Commands can't contain null bytes.")).min(1).max(12);
const settingsSchema = z.object({ command: editorCommandSchema.nullable() });
export const openInputSchema = z.object({ folder: z.string().min(1).max(400), approve: z.boolean().default(false) });

export type EditorSettings = { command: string[] | null; system: string[] };

export function systemOpener(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "darwin") return ["open"];
  if (platform === "win32") return ["explorer"];
  return ["xdg-open"];
}

export async function readEditor(root: string): Promise<EditorSettings> {
  const raw = await readFile(join(root, EDITOR_FILE), "utf8").catch(() => "");
  let parsed: unknown = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
  const settings = settingsSchema.safeParse(parsed);
  return { command: settings.success ? settings.data.command : null, system: systemOpener() };
}

export async function writeEditor(root: string, raw: unknown): Promise<EditorSettings> {
  const input = settingsSchema.parse(raw);
  const path = join(root, EDITOR_FILE);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(input, null, 2)}\n`, "utf8");
  await rename(temporary, path);
  return { command: input.command, system: systemOpener() };
}

export function editorFingerprint(command: string[]): string {
  return createHash("sha256").update(JSON.stringify(["open-editor", command])).digest("hex");
}

async function projectFolder(root: string, folder: string): Promise<string> {
  const parts = folder.split("/");
  if (parts.length !== 2 || parts[0] !== CODE_DIR || !parts[1] || parts[1].startsWith(".") || parts[1].includes("\\")) throw new Error("Pick a project folder under work/.");
  const realRoot = await realpath(root);
  const target = await realpath(resolve(realRoot, CODE_DIR, parts[1]));
  const within = relative(realRoot, target);
  if (within.startsWith("..") || isAbsolute(within)) throw new Error("That folder is outside the course.");
  if (!(await lstat(target)).isDirectory()) throw new Error(`${folder} is not a folder.`);
  return target;
}

export type OpenResult = { opened: true; command: string[] } | { needsApproval: true; command: string[]; folder: string };

export async function openInEditor(root: string, raw: unknown): Promise<OpenResult> {
  const input = openInputSchema.parse(raw);
  const target = await projectFolder(root, input.folder);
  const settings = await readEditor(root);
  const command = settings.command ?? settings.system;
  if (settings.command) {
    const fingerprint = editorFingerprint(settings.command);
    if (!(await isCommandApproved(root, fingerprint))) {
      if (!input.approve) return { needsApproval: true, command: [...settings.command, input.folder], folder: input.folder };
      await approveCommand(root, fingerprint);
    }
  }
  const [program, ...args] = command;
  if (!program) throw new Error("The editor command is empty.");
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(program, [...args, target], { cwd: target, detached: true, stdio: "ignore", windowsHide: true, shell: false });
    const timer = setTimeout(() => { child.unref(); resolvePromise(); }, 700);
    child.once("error", (error: NodeJS.ErrnoException) => { clearTimeout(timer); reject(new Error(error.code === "ENOENT" ? `${program} is not installed or not on the PATH.` : error.message)); });
  });
  return { opened: true, command: [...command, input.folder] };
}
