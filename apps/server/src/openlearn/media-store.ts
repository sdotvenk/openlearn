import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { mediaInputSchema, mediaProblems, mediaSchema, mediaWords, type Media } from "@openwork/learn-mcp";
import { OPENLEARN_DIR } from "./course.js";
import { readJson, serialized, writeJson } from "./course-state.js";

const MEDIA_DIR = join(OPENLEARN_DIR, "media");
const HISTORY_DIR = join(OPENLEARN_DIR, "history", "media");
const MEDIA_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function assertMediaId(id: string): string {
  if (!MEDIA_ID.test(id)) throw new Error("Media ids use letters, digits, - and _, up to 64 characters.");
  return id;
}

const mediaPath = (root: string, id: string) => join(root, MEDIA_DIR, `${assertMediaId(id)}.json`);

function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "media";
}

export async function readMedia(root: string, id: string): Promise<Media | null> {
  const raw = await readJson(mediaPath(root, id));
  return raw === undefined ? null : mediaSchema.parse(raw);
}

export async function listMedia(root: string): Promise<{ id: string; title: string; kind: Media["kind"]; scenes: number; minutes: number; updatedAt: string }[]> {
  let names: string[];
  try {
    names = await readdir(join(root, MEDIA_DIR));
  } catch {
    return [];
  }
  const all = await Promise.all(names.filter((name) => name.endsWith(".json")).map((name) => readMedia(root, name.slice(0, -5)).catch(() => null)));
  return all.filter((media) => media !== null)
    .map((media) => ({ id: media.id, title: media.title, kind: media.kind, scenes: media.scenes.length, minutes: Math.max(1, Math.round(mediaWords(media) / 150)), updatedAt: media.updatedAt }))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export type SaveMediaResult = { ok: true; media: Media } | { ok: false; problems: string[] };

export async function saveMedia(root: string, raw: unknown, now = new Date()): Promise<SaveMediaResult> {
  const parsed = mediaInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) };
  const problems = mediaProblems(parsed.data);
  if (problems.length) return { ok: false, problems };
  const id = assertMediaId(parsed.data.id ?? slug(parsed.data.title));
  const path = mediaPath(root, id);
  return serialized(path, async () => {
    const previous = await readMedia(root, id).catch(() => null);
    const media = mediaSchema.parse({ ...parsed.data, id, createdAt: previous?.createdAt ?? now.toISOString(), updatedAt: now.toISOString() });
    if (previous) await writeJson(join(root, HISTORY_DIR, id, `${previous.updatedAt.replace(/[:.]/g, "-")}.json`), previous);
    await writeJson(path, media);
    return { ok: true, media };
  });
}
