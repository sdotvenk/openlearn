import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { createHeadlessThreadClient, type HeadlessThreadTranscript } from "@openwork/headless-threads";
import { z } from "zod";
import type { ServerConfig, WorkspaceInfo } from "../types.js";
import { setUpCourseWorkspace } from "./course.js";
import { indexMaterials } from "./materials.js";

export const courseFromChatSchema = z.object({
  sessionId: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(120),
  folder: z.string().trim().min(1).max(1000),
  goal: z.string().trim().max(600).optional(),
});
export type CourseFromChat = z.infer<typeof courseFromChatSchema>;

const MATERIAL = /\.(pdf|epub|md|markdown|txt|html?|pptx|docx|ipynb|png|jpe?g)$/i;
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", ".opencode", ".openlearn", "dist", "build"]);
const MAX_FILES = 40;

export async function workspaceMaterials(root: string, depth = 3): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string, level: number): Promise<void> => {
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith(".") || SKIPPED_FOLDERS.has(entry.name)) continue;
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory() && level < depth) await walk(path, level + 1);
      else if (entry.isFile() && MATERIAL.test(entry.name)) found.push(path);
      if (found.length >= 2_000) return;
    }
  };
  await walk("", 0);
  return found;
}

export function transcriptText(transcript: HeadlessThreadTranscript): string {
  return transcript.messages.map((message) => [message.text, ...message.parts.flatMap((part) => (part.type === "tool" ? [JSON.stringify(part.input ?? "")] : []))].join("\n")).join("\n");
}

export function materialsMentioned(text: string, files: string[]): string[] {
  const haystack = text.toLowerCase();
  return files.filter((path) => haystack.includes(path.toLowerCase()) || haystack.includes(basename(path).toLowerCase())).slice(0, MAX_FILES);
}

export function transcriptMarkdown(title: string, transcript: HeadlessThreadTranscript): string {
  const turns = transcript.messages.filter((message) => message.text.trim() && (message.role === "user" || message.role === "assistant"));
  return [`# ${title}`, "", ...turns.flatMap((message) => [`## ${message.role === "user" ? "Me" : "Tutor"}`, "", message.text.trim(), ""])].join("\n");
}

async function assertNewFolder(folder: string, source: string): Promise<string> {
  if (!isAbsolute(folder)) throw new Error("The course folder must be an absolute path.");
  const target = resolve(folder);
  const inside = relative(resolve(source), target);
  if (!inside || (!inside.startsWith("..") && !isAbsolute(inside))) throw new Error("Put the course in its own folder, outside this workspace.");
  const existing = await readdir(target).catch(() => null);
  if (existing && existing.length) throw new Error(`${target} already has files in it.`);
  const info = await stat(target).catch(() => null);
  if (info && !info.isDirectory()) throw new Error(`${target} is a file.`);
  return target;
}

export async function seedCourse(source: string, transcript: HeadlessThreadTranscript, input: CourseFromChat): Promise<{ folder: string; copied: string[] }> {
  const folder = await assertNewFolder(input.folder, source);
  await mkdir(folder, { recursive: true });
  await setUpCourseWorkspace(folder, { title: input.title, origin: "self", ...(input.goal ? { goal: input.goal } : {}) });
  const copied = materialsMentioned(transcriptText(transcript), await workspaceMaterials(source));
  for (const path of copied) await copyFile(join(source, path), join(folder, "materials", "readings", basename(path)));
  await writeFile(join(folder, "materials", "my-notes", `${input.title.replace(/[\\/:*?"<>|]+/g, "-")} (chat).md`), transcriptMarkdown(input.title, transcript));
  await indexMaterials(folder, "materials");
  return { folder, copied: copied.map((path) => `materials/readings/${basename(path)}`) };
}

export async function courseFromChat(config: ServerConfig, workspace: WorkspaceInfo, input: CourseFromChat, signal?: AbortSignal): Promise<{ folder: string; copied: string[] }> {
  const threads = createHeadlessThreadClient({ baseUrl: `http://127.0.0.1:${config.port}`, workspaceId: workspace.id, token: config.token });
  const transcript = await threads.exportTranscript(input.sessionId, { signal });
  return seedCourse(workspace.path, transcript, input);
}
