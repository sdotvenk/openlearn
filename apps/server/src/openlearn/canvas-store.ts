import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { DEFAULT_SIZE, LAYOUT_GAP, applyCanvasOps, boxOf, canvasObjectSchema, sceneSchema, studentEventSchema, type CanvasObject, type Scene, type StudentEvent, type StudentEventInput } from "@openwork/learn-mcp";
import { OPENLEARN_DIR } from "./course.js";

const CANVAS_DIR = join(OPENLEARN_DIR, "canvas");
const HISTORY_DIR = join(OPENLEARN_DIR, "history", "canvas");
const SCENE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const POLL_MS = 300;
const KEEP_REVISIONS = 50;

export function assertSceneId(id: string): string {
  if (!SCENE_ID.test(id)) throw new Error("Canvas ids use letters, digits, - and _, up to 64 characters.");
  return id;
}

const scenePath = (root: string, id: string) => join(root, CANVAS_DIR, `${assertSceneId(id)}.json`);
const eventsPath = (root: string, id: string) => join(root, CANVAS_DIR, `${assertSceneId(id)}.events.jsonl`);

async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${randomUUID()}`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}

const queues = new Map<string, Promise<unknown>>();
function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  queues.set(key, next);
  return next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
}

export async function readScene(root: string, id: string): Promise<Scene> {
  try {
    return sceneSchema.parse(JSON.parse(await readFile(scenePath(root, id), "utf8")));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return sceneSchema.parse({ id, title: id === "main" ? "Canvas" : id });
    throw error;
  }
}

export function writeScene(root: string, scene: Scene): Promise<void> {
  const path = scenePath(root, scene.id);
  return serialized(path, async () => {
    const next = { ...scene, updatedAt: new Date().toISOString() };
    await writeAtomic(path, `${JSON.stringify(next, null, 2)}\n`);
    const history = join(root, HISTORY_DIR, scene.id);
    await writeAtomic(join(history, `${String(scene.revision).padStart(6, "0")}.json`), JSON.stringify(next));
    const old = (await readdir(history)).filter((name) => name.endsWith(".json")).sort().slice(0, -KEEP_REVISIONS);
    await Promise.all(old.map((name) => rename(join(history, name), join(history, `${name}.old`)).catch(() => undefined)));
  });
}

export async function listScenes(root: string): Promise<{ id: string; title: string; revision: number; updatedAt?: string }[]> {
  let names: string[];
  try {
    names = await readdir(join(root, CANVAS_DIR));
  } catch {
    return [];
  }
  const scenes = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => {
    const scene = await readScene(root, name.slice(0, -5)).catch(() => null);
    return scene ? { id: scene.id, title: scene.title, revision: scene.revision, updatedAt: scene.updatedAt } : null;
  }));
  return scenes.filter((scene) => scene !== null).sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
}

export async function recordStudentEvent(root: string, sceneId: string, raw: unknown): Promise<StudentEvent> {
  const input: StudentEventInput = studentEventSchema.parse(raw);
  const event: StudentEvent = { ...input, id: randomUUID(), at: new Date().toISOString(), scene: assertSceneId(sceneId) };
  const scene = await readScene(root, sceneId);
  const ops = [];
  if (event.kind === "strokes" && event.points?.length) {
    ops.push({ op: "add", object: { id: `ink-${event.id.slice(0, 8)}`, type: "ink", x: 0, y: 0, points: event.points, owner: "student", data: event.target ? { region: event.target } : undefined } });
  }
  if (event.kind === "selection" && event.value && !event.ids?.length) {
    const lowest = scene.objects.reduce((bottom, object) => Math.max(bottom, object.y + (object.h ?? 120)), 0);
    ops.push({ op: "add", object: { id: `pin-${event.id.slice(0, 8)}`, type: "excerpt", x: 40, y: lowest + 40, w: 460, path: event.target ?? "", citation: event.target ?? "", text: event.value, owner: "student" } });
  }
  const target = event.target ? scene.objects.find((object) => object.id === event.target) : undefined;
  if (event.kind === "answer" && target) ops.push({ op: "update", id: target.id, set: { data: { ...target.data, answer: event.value, answeredAt: event.at } } });
  if (ops.length) {
    const applied = applyCanvasOps(scene, ops);
    if (!applied.errors.length) await writeScene(root, applied.scene);
  }
  const path = eventsPath(root, sceneId);
  await mkdir(dirname(path), { recursive: true });
  await serialized(path, () => appendFile(path, `${JSON.stringify(event)}\n`));
  return event;
}

async function eventsSince(root: string, sceneId: string, since: string): Promise<StudentEvent[]> {
  let text: string;
  try {
    text = await readFile(eventsPath(root, sceneId), "utf8");
  } catch {
    return [];
  }
  return text.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      const value: unknown = JSON.parse(line);
      const parsed = studentEventSchema.safeParse(value);
      if (!parsed.success || typeof value !== "object" || value === null || !("at" in value) || !("id" in value)) return [];
      const at = typeof value.at === "string" ? value.at : "";
      const id = typeof value.id === "string" ? value.id : "";
      return at > since ? [{ ...parsed.data, at, id, scene: sceneId }] : [];
    } catch {
      return [];
    }
  });
}

export async function waitForStudentEvent(
  root: string,
  sceneId: string,
  filter: { kind: "answer" | "strokes" | "selection" | "any"; target?: string; timeoutMs: number },
  signal?: AbortSignal,
): Promise<StudentEvent | null> {
  const since = new Date().toISOString();
  const deadline = Date.now() + filter.timeoutMs;
  while (Date.now() < deadline && !signal?.aborted) {
    const match = (await eventsSince(root, sceneId, since)).find((event) =>
      (filter.kind === "any" || event.kind === filter.kind) && (!filter.target || event.target === filter.target));
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return null;
}

export const sceneEditSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("dismiss"), id: z.string().max(64) }),
  z.object({ kind: z.literal("restore"), object: canvasObjectSchema }),
  z.object({ kind: z.literal("place"), item: z.discriminatedUnion("type", [
    z.object({ type: z.literal("app"), appId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/) }),
    z.object({ type: z.literal("artifact"), ref: z.string().regex(/^(media|deck|file):[^\0]{1,300}$/) }),
  ]), name: z.string().trim().min(1).max(80).optional() }),
  z.object({ kind: z.literal("move"), id: z.string().max(64), x: z.number().finite(), y: z.number().finite(), w: z.number().finite().positive().optional(), h: z.number().finite().positive().optional() }),
]);

export type SceneEdit = z.infer<typeof sceneEditSchema>;

function freeSpot(scene: Scene, size: { w: number; h: number }): { x: number; y: number } {
  const boxes = scene.objects.filter((object) => object.type !== "ink" && object.type !== "arrow").map(boxOf);
  if (!boxes.length) return { x: LAYOUT_GAP, y: LAYOUT_GAP };
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const top = Math.min(...boxes.map((box) => box.y));
  if (right + LAYOUT_GAP + size.w <= 1600) return { x: right + LAYOUT_GAP, y: top };
  return { x: LAYOUT_GAP, y: Math.max(...boxes.map((box) => box.y + box.h)) + LAYOUT_GAP };
}

export async function editScene(root: string, sceneId: string, raw: unknown): Promise<{ scene: Scene; removed?: CanvasObject; added?: CanvasObject }> {
  const edit = sceneEditSchema.parse(raw);
  const scene = await readScene(root, assertSceneId(sceneId));
  if (edit.kind === "dismiss") {
    const removed = scene.objects.find((object) => object.id === edit.id);
    if (!removed) throw new Error("That is no longer on the canvas.");
    const applied = applyCanvasOps(scene, [{ op: "remove", id: edit.id }]);
    if (applied.errors.length) throw new Error(applied.errors.join(" "));
    await writeScene(root, applied.scene);
    return { scene: applied.scene, removed };
  }
  if (edit.kind === "restore") {
    const applied = applyCanvasOps(scene, [{ op: "add", object: edit.object }]);
    if (applied.errors.length) throw new Error(applied.errors.join(" "));
    await writeScene(root, applied.scene);
    return { scene: applied.scene, added: edit.object };
  }
  if (edit.kind === "move") {
    const applied = applyCanvasOps(scene, [{ op: "update", id: edit.id, set: { x: Math.round(edit.x), y: Math.round(edit.y), ...(edit.w ? { w: Math.round(edit.w) } : {}), ...(edit.h ? { h: Math.round(edit.h) } : {}) } }]);
    if (applied.errors.length) throw new Error(applied.errors.join(" "));
    await writeScene(root, applied.scene);
    return { scene: applied.scene };
  }
  const size = DEFAULT_SIZE[edit.item.type];
  const spot = freeSpot(scene, size);
  const suffix = randomUUID().slice(0, 6);
  const base = { x: spot.x, y: spot.y, w: size.w, h: size.h, owner: "student", ...(edit.name ? { name: edit.name } : {}) };
  const object = canvasObjectSchema.parse(edit.item.type === "app"
    ? { ...base, id: `pin-${edit.item.appId}-${suffix}`.slice(0, 64), type: "app", appId: edit.item.appId }
    : { ...base, id: `pin-${suffix}`, type: "artifact", ref: edit.item.ref });
  const applied = applyCanvasOps(scene, [{ op: "add", object }]);
  if (applied.errors.length) throw new Error(applied.errors.join(" "));
  await writeScene(root, applied.scene);
  return { scene: applied.scene, added: object };
}
