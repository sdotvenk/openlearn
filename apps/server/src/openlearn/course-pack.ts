import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { buildZip, listZipEntries, readZipEntryData, type ZipLimits } from "@openwork/workbook";
import { z } from "zod";
import { COURSE_MANIFEST_FILENAME, courseManifestSchema, readCourseManifest } from "./course.js";
import { addCards, deckSchema } from "./flashcards.js";
import { indexMaterials } from "./materials.js";
import { learningMapSchema, shareableMap } from "./learning-map.js";
import { activitySchema } from "./activities.js";
import { mediaSchema } from "@openwork/learn-mcp";

export const PACK_FORMAT = "openlearn-pack";
const PACK_MANIFEST = "pack.json";
export const PACK_LIMITS: Required<ZipLimits> = {
  maxCompressedBytes: 256 * 1024 * 1024,
  maxEntries: 5_000,
  maxEntryUncompressedBytes: 64 * 1024 * 1024,
  maxTotalUncompressedBytes: 512 * 1024 * 1024,
};

const ALWAYS = ["textbook", "guides", "activities", ".opencode/skills", ".openlearn/flashcards", ".openlearn/media"];
const MAP_PACK_PATH = ".openlearn/map.json";
const ALWAYS_FILES = [".openlearn/instructor-profile.md", ".openlearn/subject-profile.md", ".openlearn/book-design.md", MAP_PACK_PATH];
const OPTIONAL = { materials: "materials", notes: "notes" } as const;
const SKIP_NAMES = new Set([".DS_Store", "Thumbs.db"]);

export const packOptionsSchema = z.object({ materials: z.boolean().default(false), notes: z.boolean().default(false) });
export type PackOptions = z.input<typeof packOptionsSchema>;

const packManifestSchema = z.object({
  format: z.literal(PACK_FORMAT),
  version: z.literal(1),
  title: z.string(),
  code: z.string().optional(),
  createdAt: z.string(),
  includes: z.object({ materials: z.boolean(), notes: z.boolean() }),
});

async function walk(root: string, relativeDir: string, found: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(join(root, relativeDir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_NAMES.has(entry.name) || entry.name.endsWith(".tmp") || entry.name.includes(".tmp-")) continue;
    const path = posix.join(relativeDir, entry.name);
    if (entry.isDirectory()) await walk(root, path, found);
    else if (entry.isFile()) found.push(path);
  }
}

function resetSchedules(text: string): string {
  const deck = deckSchema.parse(JSON.parse(text));
  return `${JSON.stringify({ ...deck, cards: deck.cards.map((card) => ({ ...card, schedule: { due: card.createdAt, intervalDays: 0, ease: 2.5, reps: 0, lapses: 0 } })) }, null, 2)}\n`;
}

export async function exportCoursePack(root: string, rawOptions: PackOptions = {}, now = new Date()): Promise<{ bytes: Uint8Array; fileName: string; files: number }> {
  const options = packOptionsSchema.parse(rawOptions);
  const manifest = await readCourseManifest(root);
  if (!manifest) throw new Error("This folder is not an OpenLearn course.");
  const paths: string[] = [];
  for (const dir of [...ALWAYS, ...(options.materials ? [OPTIONAL.materials] : []), ...(options.notes ? [OPTIONAL.notes] : [])]) await walk(root, dir, paths);
  for (const file of ALWAYS_FILES) if (await stat(join(root, file)).then((info) => info.isFile(), () => false)) paths.push(file);
  const files = [];
  for (const path of paths.sort()) {
    const data = await readFile(join(root, path));
    const text = path.startsWith(".openlearn/flashcards/") && path.endsWith(".json")
      ? resetSchedules(data.toString("utf8"))
      : path === MAP_PACK_PATH ? `${JSON.stringify(shareableMap(learningMapSchema.parse(JSON.parse(data.toString("utf8")))), null, 2)}\n` : null;
    files.push({ name: path, data: text === null ? new Uint8Array(data) : new TextEncoder().encode(text) });
  }
  const course = { version: 1, title: manifest.title, ...(manifest.code ? { code: manifest.code } : {}), ...(manifest.term ? { term: manifest.term } : {}), ...(manifest.instructor ? { instructor: manifest.instructor } : {}), kind: manifest.kind, origin: manifest.origin, learningMode: "tutor", components: manifest.components };
  const pack = { format: PACK_FORMAT, version: 1, title: manifest.title, ...(manifest.code ? { code: manifest.code } : {}), createdAt: now.toISOString(), includes: options };
  const bytes = await buildZip([
    { name: PACK_MANIFEST, data: new TextEncoder().encode(`${JSON.stringify(pack, null, 2)}\n`) },
    { name: COURSE_MANIFEST_FILENAME, data: new TextEncoder().encode(`${JSON.stringify(course, null, 2)}\n`) },
    ...files,
  ], PACK_LIMITS);
  const slug = `${manifest.code ?? manifest.title}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "course";
  return { bytes, fileName: `${slug}.openlearn.zip`, files: files.length };
}

function safeEntry(name: string): boolean {
  if (!name || name.endsWith("/") || name.includes("\\") || name.startsWith("/") || /^[A-Za-z]:/.test(name)) return false;
  const parts = name.split("/");
  if (parts.some((part) => part === ".." || part === "." || part === "")) return false;
  const allowed = [...ALWAYS, OPTIONAL.materials, OPTIONAL.notes];
  return name === PACK_MANIFEST || name === COURSE_MANIFEST_FILENAME || ALWAYS_FILES.includes(name) || allowed.some((dir) => name.startsWith(`${dir}/`));
}

function sideBySide(path: string): string {
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  return dot > slash ? `${path.slice(0, dot)}.imported${path.slice(dot)}` : `${path}.imported`;
}

export type ImportReport = { title: string; added: number; unchanged: number; keptYours: string[]; sideBySide: string[]; cards: number; rejected: string[] };

export async function importCoursePack(root: string, bytes: Uint8Array): Promise<ImportReport> {
  const entries = listZipEntries(bytes, PACK_LIMITS);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const packEntry = byName.get(PACK_MANIFEST);
  if (!packEntry) throw new Error("This is not an OpenLearn course pack (pack.json is missing).");
  const pack = packManifestSchema.parse(JSON.parse(new TextDecoder().decode(await readZipEntryData(bytes, packEntry))));
  const report: ImportReport = { title: pack.title, added: 0, unchanged: 0, keptYours: [], sideBySide: [], cards: 0, rejected: [] };
  for (const entry of entries) {
    if (entry.name === PACK_MANIFEST || entry.name.endsWith("/")) continue;
    if (!safeEntry(entry.name)) {
      report.rejected.push(entry.name);
      continue;
    }
    const data = await readZipEntryData(bytes, entry);
    const target = join(root, ...entry.name.split("/"));
    if (entry.name === COURSE_MANIFEST_FILENAME) {
      if (await readCourseManifest(root).catch(() => null)) continue;
      courseManifestSchema.parse(JSON.parse(new TextDecoder().decode(data)));
    }
    if (entry.name.startsWith("activities/") && entry.name.endsWith(".json")) activitySchema.parse(JSON.parse(new TextDecoder().decode(data)));
    if (entry.name === MAP_PACK_PATH) learningMapSchema.parse(JSON.parse(new TextDecoder().decode(data)));
    if (entry.name.startsWith(".openlearn/flashcards/") && entry.name.endsWith(".json")) {
      const deck = deckSchema.parse(JSON.parse(new TextDecoder().decode(data)));
      report.cards += (await addCards(root, deck.title, deck.cards.map(({ front, back, cite, concept }) => ({ front, back, cite, concept })))).added;
      continue;
    }
    if (entry.name.startsWith(".openlearn/media/") && entry.name.endsWith(".json")) {
      const media = mediaSchema.parse(JSON.parse(new TextDecoder().decode(data)));
      const existingMedia = await readFile(target).catch(() => null);
      if (existingMedia && Buffer.compare(existingMedia, Buffer.from(data)) === 0) {
        report.unchanged += 1;
        continue;
      }
      if (existingMedia) {
        const id = `${media.id.slice(0, 55)}-imported`;
        await writeFile(join(root, ".openlearn", "media", `${id}.json`), `${JSON.stringify({ ...media, id }, null, 2)}\n`);
        report.sideBySide.push(`.openlearn/media/${id}.json`);
        continue;
      }
    }
    const existing = await readFile(target).catch(() => null);
    if (existing && Buffer.compare(existing, Buffer.from(data)) === 0) {
      report.unchanged += 1;
      continue;
    }
    if (existing) {
      if (entry.name.startsWith(".opencode/skills/") || ALWAYS_FILES.includes(entry.name)) {
        report.keptYours.push(entry.name);
        continue;
      }
      const alternate = sideBySide(entry.name);
      await mkdir(dirname(join(root, alternate)), { recursive: true });
      await writeFile(join(root, ...alternate.split("/")), data);
      report.sideBySide.push(alternate);
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
    report.added += 1;
  }
  await indexMaterials(root).catch(() => undefined);
  await indexMaterials(root, "textbook").catch(() => undefined);
  return report;
}
