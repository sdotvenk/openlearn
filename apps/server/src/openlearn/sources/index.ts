import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { z } from "zod";
import type { ServerConfig } from "../../types.js";
import { indexMaterials } from "../materials.js";
import { canvasBase, syncCanvas } from "./canvas.js";
import { LABEL, labelFor, mirrorFolder } from "./folder.js";
import { pollDeviceCode, startDeviceCode, syncOneNote } from "./onenote.js";
import { publicSources, readSources, sourcesPath, updateSources, type Fetch, type SyncResult } from "./store.js";

export { publicSources, sourcesSummary, readSources, sourcesPath } from "./store.js";

export const LINKED_DIR = join("materials", "linked");

export const folderInputSchema = z.object({ path: z.string().min(1).max(1_000), label: z.string().max(40).optional() });
export const canvasInputSchema = z.object({ baseUrl: z.string().url(), token: z.string().min(10).max(400), courseId: z.string().regex(/^\d+$/, "Use the number in the course's Canvas address, such as 12345 in /courses/12345.") });
export const onenoteInputSchema = z.object({ clientId: z.string().regex(/^[0-9a-f-]{36}$/i, "Use the application (client) id from your Microsoft app registration."), tenant: z.string().max(100).default("common"), notebook: z.string().max(200).optional() });

type Context = { config: Pick<ServerConfig, "configPath">; workspace: { id: string; path: string }; fetch: Fetch };

function within(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

export async function addFolder(context: Context, raw: unknown) {
  const input = folderInputSchema.parse(raw);
  if (!isAbsolute(input.path)) throw new Error("Give the full path of the folder, such as /Users/you/Google Drive/CS 61B.");
  const resolved = await realpath(input.path).catch(() => null);
  if (!resolved || !(await stat(resolved)).isDirectory()) throw new Error("That folder does not exist on this computer, or is not available offline.");
  const course = await realpath(context.workspace.path);
  if (within(course, resolved) || within(resolved, course)) throw new Error("Link a folder outside the course; files already in the course are indexed directly.");
  if (resolved.split(sep).filter(Boolean).length < 2) throw new Error("Pick the course's own folder, not a whole drive.");
  const label = labelFor(input.label ?? basename(resolved));
  if (!LABEL.test(label)) throw new Error("The label can use letters, digits and dashes.");
  const sources = await updateSources(sourcesPath(context.config, context.workspace.id), (current) => {
    if (current.folders.some((folder) => folder.label === label)) throw new Error(`A folder is already linked as "${label}". Choose another label.`);
    return { ...current, folders: [...current.folders, { id: randomUUID().slice(0, 8), label, path: resolved }] };
  });
  return publicSources(sources);
}

export async function removeFolder(context: Context, id: string) {
  return publicSources(await updateSources(sourcesPath(context.config, context.workspace.id), (current) => ({ ...current, folders: current.folders.filter((folder) => folder.id !== id) })));
}

export async function setCanvas(context: Context, raw: unknown | null) {
  const input = raw === null ? null : canvasInputSchema.parse(raw);
  if (input) canvasBase(input.baseUrl);
  return publicSources(await updateSources(sourcesPath(context.config, context.workspace.id), (current) => ({ ...current, canvas: input ? { ...input, baseUrl: canvasBase(input.baseUrl) } : undefined })));
}

export async function startOneNote(context: Context, raw: unknown) {
  const input = onenoteInputSchema.parse(raw);
  const started = await startDeviceCode(context.fetch, { ...input });
  return publicSources(await updateSources(sourcesPath(context.config, context.workspace.id), (current) => ({ ...current, onenote: started })));
}

export async function pollOneNote(context: Context) {
  let state = "expired";
  const sources = await updateSources(sourcesPath(context.config, context.workspace.id), async (current) => {
    if (!current.onenote) return current;
    const polled = await pollDeviceCode(context.fetch, current.onenote);
    state = polled.state;
    return { ...current, onenote: polled.source };
  });
  return { state, sources: publicSources(sources) };
}

export async function removeOneNote(context: Context) {
  return publicSources(await updateSources(sourcesPath(context.config, context.workspace.id), (current) => ({ ...current, onenote: undefined })));
}

function failed(error: unknown, now: Date): SyncResult {
  return { at: now.toISOString(), ok: false, added: 0, updated: 0, skipped: 0, notes: [error instanceof Error ? error.message : String(error)] };
}

export async function syncSources(context: Context, now = new Date()) {
  const path = sourcesPath(context.config, context.workspace.id);
  const root = context.workspace.path;
  const sources = await updateSources(path, async (current) => {
    const folders = [];
    for (const folder of current.folders) folders.push({ ...folder, last: await mirrorFolder(folder.path, join(root, LINKED_DIR, folder.label), now).catch((error: unknown) => failed(error, now)) });
    const canvas = current.canvas ? { ...current.canvas, last: await syncCanvas(root, current.canvas, context.fetch, now).catch((error: unknown) => failed(error, now)) } : undefined;
    let onenote = current.onenote;
    if (onenote?.refreshToken) {
      const synced = await syncOneNote(root, onenote, context.fetch, now).then((value) => value, (error: unknown) => ({ result: failed(error, now), source: onenote }));
      onenote = synced.source ? { ...synced.source, last: synced.result } : onenote;
    }
    return { ...current, folders, canvas, onenote };
  });
  const indexed = await indexMaterials(root).then(({ summary }) => ({ indexed: summary.indexed.length, files: summary.files, needsTranscription: summary.needsTranscription.length }), () => null);
  return { sources: publicSources(sources), indexed };
}

export async function sourcesStatus(context: Pick<Context, "config" | "workspace">) {
  return publicSources(await readSources(sourcesPath(context.config, context.workspace.id)));
}
