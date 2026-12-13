import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { runtimeStorageDir } from "../../runtime-db.js";
import type { ServerConfig } from "../../types.js";
import { serialized } from "../course-state.js";

export const syncResultSchema = z.object({
  at: z.string(),
  ok: z.boolean(),
  added: z.number().int().default(0),
  updated: z.number().int().default(0),
  skipped: z.number().int().default(0),
  notes: z.array(z.string()).default([]),
});
export type SyncResult = z.infer<typeof syncResultSchema>;

const folderSourceSchema = z.object({ id: z.string(), label: z.string(), path: z.string(), last: syncResultSchema.optional() });
const canvasSourceSchema = z.object({ baseUrl: z.string().url(), token: z.string().min(1), courseId: z.string().regex(/^\d+$/), last: syncResultSchema.optional() });
const onenoteSourceSchema = z.object({
  clientId: z.string().min(1),
  tenant: z.string().default("common"),
  notebook: z.string().optional(),
  refreshToken: z.string().optional(),
  accessToken: z.string().optional(),
  expiresAt: z.number().optional(),
  pending: z.object({ deviceCode: z.string(), userCode: z.string(), verificationUri: z.string(), expiresAt: z.number(), interval: z.number() }).optional(),
  last: syncResultSchema.optional(),
});

export const sourcesSchema = z.object({
  folders: z.array(folderSourceSchema).max(20).default([]),
  canvas: canvasSourceSchema.optional(),
  onenote: onenoteSourceSchema.optional(),
});
export type Sources = z.infer<typeof sourcesSchema>;
export type FolderSource = z.infer<typeof folderSourceSchema>;
export type CanvasSource = z.infer<typeof canvasSourceSchema>;
export type OneNoteSource = z.infer<typeof onenoteSourceSchema>;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,120}$/;

export function sourcesPath(config: Pick<ServerConfig, "configPath">, workspaceId: string): string {
  if (!WORKSPACE_ID.test(workspaceId)) throw new Error("Invalid workspace id.");
  return join(runtimeStorageDir(config), "openlearn-sources", `${workspaceId}.json`);
}

export async function readSources(path: string): Promise<Sources> {
  try {
    return sourcesSchema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return sourcesSchema.parse({});
    throw error;
  }
}

export function updateSources(path: string, change: (sources: Sources) => Sources | Promise<Sources>): Promise<Sources> {
  return serialized(path, async () => {
    const next = sourcesSchema.parse(await change(await readSources(path)));
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.tmp-${process.pid}-${randomUUID()}`;
    await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, path);
    return next;
  });
}

export function publicSources(sources: Sources) {
  return {
    folders: sources.folders.map(({ id, label, path, last }) => ({ id, label, path, last })),
    canvas: sources.canvas ? { baseUrl: sources.canvas.baseUrl, courseId: sources.canvas.courseId, last: sources.canvas.last } : null,
    onenote: sources.onenote ? {
      notebook: sources.onenote.notebook ?? null,
      signedIn: Boolean(sources.onenote.refreshToken),
      pending: sources.onenote.pending ? { userCode: sources.onenote.pending.userCode, verificationUri: sources.onenote.pending.verificationUri } : null,
      last: sources.onenote.last,
    } : null,
  };
}

export function sourcesSummary(sources: Sources): string {
  const lines = [
    ...sources.folders.map((folder) => `Folder "${folder.label}" (${folder.path}) mirrors into materials/${folder.label}/${folder.last ? `, last synced ${folder.last.at}` : ", not synced yet"}.`),
    sources.canvas ? `Canvas course ${sources.canvas.courseId} at ${sources.canvas.baseUrl} syncs into materials/canvas/${sources.canvas.last ? `, last synced ${sources.canvas.last.at}` : ", not synced yet"}.` : "",
    sources.onenote ? `OneNote${sources.onenote.notebook ? ` notebook "${sources.onenote.notebook}"` : ""} syncs into materials/onenote/: ${sources.onenote.refreshToken ? "signed in" : "not signed in yet"}.` : "",
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : "No sources are linked. The student can link a synced Drive, OneDrive or iCloud folder, a Canvas course or OneNote in the studio's Sources tab.";
}
