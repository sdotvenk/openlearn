import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import { approveCommand, isCommandApproved } from "./activities.js";
import { assertAppId, readApp } from "./app-store.js";
import { CODE_DIR } from "./code-store.js";

const MAX_OUTPUT = 64 * 1024;

export const appExecSchema = z.object({
  command: z.array(z.string().min(1).max(2_000).refine((part) => !part.includes("\0"), "Commands can't contain null bytes.")).min(1).max(40),
  stdin: z.string().max(200_000).optional(),
  timeoutSeconds: z.number().int().min(1).max(300).default(60),
  approve: z.boolean().default(false),
});

export type AppExecResult = { needsApproval: true; command: string[]; folder: string; app: string } | { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean };

export function appExecFingerprint(appId: string, command: string[]): string {
  return createHash("sha256").update(JSON.stringify(["app-exec", appId, command])).digest("hex");
}

function tail(text: string): string {
  return text.length > MAX_OUTPUT ? `…\n${text.slice(-MAX_OUTPUT)}` : text;
}

export async function appExec(root: string, appId: string, raw: unknown): Promise<AppExecResult> {
  const id = assertAppId(appId);
  const app = await readApp(root, id);
  if (!app) throw new Error("That app does not exist.");
  const input = appExecSchema.parse(raw);
  const relativeFolder = `${CODE_DIR}/${id}`;
  const fingerprint = appExecFingerprint(id, input.command);
  if (!(await isCommandApproved(root, fingerprint))) {
    if (!input.approve) return { needsApproval: true, command: input.command, folder: relativeFolder, app: app.title };
    await approveCommand(root, fingerprint);
  }
  const realRoot = await realpath(root);
  const folder = join(realRoot, CODE_DIR, id);
  await mkdir(folder, { recursive: true });
  const within = relative(realRoot, await realpath(folder));
  if (within.startsWith("..") || isAbsolute(within)) throw new Error("The app's folder is outside the course.");
  const [program, ...args] = input.command;
  if (!program) throw new Error("The command is empty.");
  return new Promise((resolvePromise) => {
    const child = execFile(program, args, { cwd: folder, timeout: input.timeoutSeconds * 1000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, shell: false }, (error, stdout, stderr) => {
      const timedOut = Boolean(error && "killed" in error && error.killed);
      const missing = error && error.code === "ENOENT" ? `${program} is not installed or not on the PATH.\n` : "";
      resolvePromise({ exitCode: error ? (typeof error.code === "number" ? error.code : null) : 0, stdout: tail(stdout), stderr: tail(`${missing}${stderr}${timedOut ? `\nStopped after ${input.timeoutSeconds} seconds.` : ""}`), timedOut });
    });
    if (input.stdin !== undefined) child.stdin?.end(input.stdin);
    else child.stdin?.end();
  });
}
