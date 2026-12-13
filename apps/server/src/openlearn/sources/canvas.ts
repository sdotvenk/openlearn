import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { applyLearnerChange, readJson, updateLearnerModel, writeJson } from "../course-state.js";
import { MAX_MATERIAL_BYTES } from "../materials.js";
import type { CanvasSource, Fetch, SyncResult } from "./store.js";

const MANIFEST = join(".openlearn", "sources", "canvas-files.json");
const MAX_PAGES = 20;
const MAX_FILES = 500;

const courseSchema = z.object({ name: z.string().default("Course"), course_code: z.string().nullish(), syllabus_body: z.string().nullish() });
const assignmentSchema = z.object({
  id: z.number(),
  name: z.string(),
  due_at: z.string().nullish(),
  points_possible: z.number().nullish(),
  html_url: z.string().nullish(),
  description: z.string().nullish(),
});
const fileSchema = z.object({ id: z.number(), display_name: z.string(), size: z.number().default(0), url: z.string(), updated_at: z.string().nullish() });
const manifestSchema = z.record(z.string(), z.object({ updatedAt: z.string(), path: z.string() }));

export function canvasBase(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost") throw new Error("Canvas addresses must use https.");
  return url.origin;
}

function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const match = /<([^>]+)>;\s*rel="next"/.exec(part);
    if (match?.[1]) return match[1];
  }
  return null;
}

async function canvasJson(fetch: Fetch, source: CanvasSource, path: string): Promise<{ data: unknown; next: string | null; status: number }> {
  const base = canvasBase(source.baseUrl);
  const url = path.startsWith("http") ? path : `${base}${path}`;
  if (new URL(url).origin !== base) throw new Error("Canvas pointed outside the course's site.");
  const response = await fetch(url, { headers: { authorization: `Bearer ${source.token}`, accept: "application/json" }, redirect: "error" });
  if (response.status === 401) throw new Error("Canvas refused the access token. Make a new one under Account, Settings, New access token.");
  if (!response.ok) return { data: null, next: null, status: response.status };
  return { data: await response.json(), next: nextLink(response.headers.get("link")), status: response.status };
}

async function canvasList<T>(fetch: Fetch, source: CanvasSource, path: string, schema: z.ZodType<T>): Promise<{ items: T[]; status: number }> {
  const items: T[] = [];
  let next: string | null = path;
  let status = 200;
  for (let page = 0; next && page < MAX_PAGES; page += 1) {
    const result = await canvasJson(fetch, source, next);
    status = result.status;
    if (!Array.isArray(result.data)) break;
    for (const entry of result.data) {
      const parsed = schema.safeParse(entry);
      if (parsed.success) items.push(parsed.data);
    }
    next = result.next;
  }
  return { items, status };
}

export function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/^\.+/, "").trim().slice(0, 160) || "file";
}

function deadlineKind(name: string): "exam" | "quiz" | "project" | "assignment" {
  if (/\b(midterm|final|exam)\b/i.test(name)) return "exam";
  if (/\bquiz\b/i.test(name)) return "quiz";
  if (/\bproject\b/i.test(name)) return "project";
  return "assignment";
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function syncCanvas(root: string, source: CanvasSource, fetch: Fetch, now = new Date()): Promise<SyncResult> {
  const result: SyncResult = { at: now.toISOString(), ok: true, added: 0, updated: 0, skipped: 0, notes: [] };
  const dir = join(root, "materials", "canvas");
  await mkdir(join(dir, "files"), { recursive: true });
  const id = source.courseId;
  const course = courseSchema.parse((await canvasJson(fetch, source, `/api/v1/courses/${id}?include[]=syllabus_body`)).data ?? {});
  if (course.syllabus_body) {
    await writeFile(join(dir, "syllabus.html"), `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(course.name)} syllabus</title></head><body><h1>${escapeHtml(course.name)} syllabus</h1>\n${course.syllabus_body}\n</body></html>\n`);
    result.updated += 1;
  }

  const assignments = await canvasList(fetch, source, `/api/v1/courses/${id}/assignments?per_page=100&order_by=due_at`, assignmentSchema);
  if (assignments.items.length) {
    const lines = [`# ${course.name}: assignments`, "", `Synced from Canvas on ${now.toISOString().slice(0, 10)}.`, ""];
    for (const assignment of assignments.items) {
      lines.push(`## ${assignment.name}`, "", `- Due: ${assignment.due_at ?? "no due date"}`, ...(assignment.points_possible ? [`- Points: ${assignment.points_possible}`] : []), ...(assignment.html_url ? [`- Canvas: ${assignment.html_url}`] : []), "");
      if (assignment.description) lines.push(assignment.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 2_000), "");
    }
    await writeFile(join(dir, "assignments.md"), `${lines.join("\n")}\n`);
    const today = now.toISOString().slice(0, 10);
    const upcoming = assignments.items.filter((assignment) => assignment.due_at && assignment.due_at.slice(0, 10) >= today);
    await updateLearnerModel(root, (model, stamp) => upcoming.reduce((next, assignment) => applyLearnerChange(next, { deadline: { title: assignment.name.slice(0, 160), date: (assignment.due_at ?? today).slice(0, 10), kind: deadlineKind(assignment.name) } }, stamp), model));
    result.notes.push(`${assignments.items.length} assignments, ${upcoming.length} still to come, added as deadlines.`);
  }

  const files = await canvasList(fetch, source, `/api/v1/courses/${id}/files?per_page=100`, fileSchema);
  if (files.status === 401 || files.status === 403) result.notes.push("This course hides its Files page, so files were not synced; modules and pages still link them in Canvas.");
  const manifest = manifestSchema.safeParse(await readJson(join(root, MANIFEST)).catch(() => undefined));
  const known = manifest.success ? manifest.data : {};
  for (const file of files.items.slice(0, MAX_FILES)) {
    const key = String(file.id);
    const updatedAt = file.updated_at ?? "";
    if (known[key]?.updatedAt === updatedAt) continue;
    if (file.size > MAX_MATERIAL_BYTES) {
      result.skipped += 1;
      continue;
    }
    const download = await fetch(file.url, { headers: new URL(file.url).origin === canvasBase(source.baseUrl) ? { authorization: `Bearer ${source.token}` } : {}, redirect: "manual" });
    const location = download.headers.get("location");
    const body = location && download.status >= 300 && download.status < 400 ? await fetch(new URL(location, file.url).toString(), { redirect: "follow" }) : download;
    if (!body.ok) {
      result.skipped += 1;
      continue;
    }
    const path = join("materials", "canvas", "files", safeName(file.display_name));
    await writeFile(join(root, path), new Uint8Array(await body.arrayBuffer()));
    if (known[key]) result.updated += 1;
    else result.added += 1;
    known[key] = { updatedAt, path };
  }
  await writeJson(join(root, MANIFEST), known);
  return result;
}
