import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { applyCanvasOps } from "@openwork/learn-mcp";
import { OPENLEARN_DIR } from "./course.js";
import { listScenes, readScene, writeScene } from "./canvas-store.js";
import { RECIPES, starterRecipes } from "./recipes.js";

const APPS_DIR = join(OPENLEARN_DIR, "apps");
const APP_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_STATE_BYTES = 256_000;

export const appMountSchema = z.enum(["tab", "beside"]);
export const appStatusSchema = z.enum(["draft", "kept"]);
export const appOriginSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("book"), file: z.string().max(130), olId: z.string().max(120).optional(), excerpt: z.string().max(400).optional() }),
  z.object({ kind: z.literal("canvas"), scene: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default("main") }),
  z.object({ kind: z.literal("course") }),
]);

export const appInputSchema = z.object({
  id: z.string().regex(APP_ID, "Ids use lowercase letters, digits and -, up to 48 characters."),
  title: z.string().trim().min(1).max(40),
  glyph: z.string().trim().min(1).max(2).describe("One or two characters shown as the app's icon."),
  html: z.string().min(1).max(400_000).describe("A self-contained page. It runs sandboxed with no network, and talks to the studio only through window.openlearn."),
  mounts: z.array(appMountSchema).min(1).max(2).default(["tab", "beside"]),
  concepts: z.array(z.string().max(80)).max(40).default([]),
  chapters: z.array(z.string().max(130)).max(40).default([]),
  status: appStatusSchema.default("draft").describe("draft shows it to the student as a pop-up to keep or dismiss; kept files it where it belongs."),
  origin: appOriginSchema.default({ kind: "canvas", scene: "main" }).describe("Where it lives once kept: the book passage it was made from, a canvas, or course for a course-wide app such as the textbook."),
  recipe: z.string().max(48).optional().describe("The app-recipes recipe this app was built from."),
});

export const courseAppSchema = appInputSchema.extend({ createdAt: z.string(), updatedAt: z.string() });
export type CourseApp = z.infer<typeof courseAppSchema>;
export type CourseAppSummary = Omit<CourseApp, "html">;

export function assertAppId(id: string): string {
  if (!APP_ID.test(id)) throw new Error("That app id is not valid.");
  return id;
}

const appPath = (root: string, id: string) => join(root, APPS_DIR, `${assertAppId(id)}.json`);
const statePath = (root: string, id: string) => join(root, APPS_DIR, `${assertAppId(id)}.state.json`);
const kitPath = (root: string, id: string) => join(root, APPS_DIR, `${assertAppId(id)}.kit.json`);

export const kitValuesSchema = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,31}$/), z.union([z.number().finite(), z.string().max(400), z.boolean()])).refine((values) => Object.keys(values).length <= 200, "Too many values.");
export type KitValues = z.infer<typeof kitValuesSchema>;

async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${randomUUID()}`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readApp(root: string, id: string): Promise<CourseApp | null> {
  try {
    return courseAppSchema.parse(JSON.parse(await readFile(appPath(root, id), "utf8")));
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export async function saveApp(root: string, input: z.input<typeof appInputSchema>): Promise<CourseApp> {
  const parsed = appInputSchema.parse(input);
  const existing = await readApp(root, parsed.id);
  const now = new Date().toISOString();
  const app: CourseApp = { ...parsed, status: existing?.status === "kept" ? "kept" : parsed.status, createdAt: existing?.createdAt ?? now, updatedAt: now };
  await writeAtomic(appPath(root, app.id), `${JSON.stringify(app, null, 2)}\n`);
  if (app.status === "kept") await placeOnCanvas(root, app);
  return app;
}

export async function listApps(root: string): Promise<CourseAppSummary[]> {
  let names: string[];
  try {
    names = await readdir(join(root, APPS_DIR));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
  const ids = names.filter((name) => name.endsWith(".json") && !name.endsWith(".state.json")).map((name) => name.slice(0, -5)).filter((id) => APP_ID.test(id));
  const apps = await Promise.all(ids.map((id) => readApp(root, id).catch(() => null)));
  return apps
    .filter((app): app is CourseApp => app !== null)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .map(({ html: _html, ...summary }) => summary);
}

export async function readAppState(root: string, id: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(statePath(root, id), "utf8"));
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export async function writeAppState(root: string, id: string, value: unknown): Promise<void> {
  if (!(await readApp(root, id))) throw new Error("That app does not exist.");
  const text = JSON.stringify({ value, savedAt: new Date().toISOString() });
  if (text.length > MAX_STATE_BYTES) throw new Error("That saved state is too large.");
  await writeAtomic(statePath(root, id), text);
}

export async function readAppKit(root: string, id: string): Promise<KitValues> {
  try {
    const parsed = kitValuesSchema.safeParse(JSON.parse(await readFile(kitPath(root, id), "utf8")));
    return parsed.success ? parsed.data : {};
  } catch (error) {
    if (missing(error) || error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function writeAppKit(root: string, id: string, values: KitValues): Promise<void> {
  if (!(await readApp(root, id))) throw new Error("That app does not exist.");
  await writeAtomic(kitPath(root, id), JSON.stringify(values));
}

async function placeOnCanvas(root: string, app: CourseApp): Promise<void> {
  if (app.origin.kind !== "canvas") return;
  const scene = await readScene(root, app.origin.scene);
  if (scene.objects.some((object) => object.type === "app" && object.appId === app.id)) return;
  const lowest = scene.objects.reduce((bottom, object) => Math.max(bottom, object.y + (object.h ?? 200)), 0);
  const applied = applyCanvasOps(scene, [{ op: "add", object: { id: `app-${app.id}`.slice(0, 64), type: "app", appId: app.id, x: 40, y: lowest + 40, w: 560, h: 420 } }]);
  if (applied.errors.length) throw new Error(applied.errors.join(" "));
  await writeScene(root, applied.scene);
}

export async function keepApp(root: string, id: string): Promise<CourseApp> {
  const app = await readApp(root, id);
  if (!app) throw new Error("That app does not exist.");
  const kept: CourseApp = { ...app, status: "kept", updatedAt: new Date().toISOString() };
  await writeAtomic(appPath(root, id), `${JSON.stringify(kept, null, 2)}\n`);
  await placeOnCanvas(root, kept);
  return kept;
}

export async function deleteApp(root: string, id: string): Promise<void> {
  await rm(appPath(root, id), { force: true });
  await rm(statePath(root, id), { force: true });
  await rm(kitPath(root, id), { force: true });
  for (const summary of await listScenes(root)) {
    const scene = await readScene(root, summary.id);
    const ops = scene.objects.filter((object) => object.type === "app" && object.appId === id).map((object) => ({ op: "remove" as const, id: object.id }));
    if (ops.length) await writeScene(root, applyCanvasOps(scene, ops).scene);
  }
}

const STARTED_FILE = join(OPENLEARN_DIR, "starter-apps.json");

async function startedRecipes(root: string): Promise<string[]> {
  const parsed = z.array(z.string()).safeParse(await readFile(join(root, STARTED_FILE), "utf8").then((text) => JSON.parse(text), () => []));
  return parsed.success ? parsed.data : [];
}

export async function ensureStarterApps(root: string): Promise<string[]> {
  const started = new Set(await startedRecipes(root));
  const installed: string[] = [];
  let changed = false;
  for (const recipe of starterRecipes()) {
    if (started.has(recipe.id) || !recipe.html) continue;
    started.add(recipe.id);
    changed = true;
    if (await readApp(root, recipe.id)) continue;
    const now = new Date().toISOString();
    const app: CourseApp = { ...appInputSchema.parse({ id: recipe.id, title: recipe.title, glyph: recipe.glyph, html: recipe.html, status: "kept", origin: { kind: "course" }, recipe: recipe.id }), createdAt: now, updatedAt: now };
    await writeAtomic(appPath(root, app.id), `${JSON.stringify(app, null, 2)}\n`);
    installed.push(app.id);
  }
  if (changed) await writeAtomic(join(root, STARTED_FILE), `${JSON.stringify([...started].sort(), null, 2)}\n`);
  return installed;
}

export async function resetStarterApp(root: string, id: string): Promise<CourseApp> {
  const app = await readApp(root, id);
  const recipe = RECIPES.find((entry) => entry.id === app?.recipe);
  if (!app || !recipe?.html) throw new Error("That app was not built from a recipe.");
  const next: CourseApp = { ...app, html: recipe.html, updatedAt: new Date().toISOString() };
  await writeAtomic(appPath(root, id), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
