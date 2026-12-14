import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { OPENLEARN_DIR, tutorProgressSchema } from "./course.js";

export const MAP_FILE = join(OPENLEARN_DIR, "map.json");
const MAP_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;

export const conceptStatusSchema = z.enum(["todo", "learning", "done", "skip"]);

const idSchema = z.string().regex(MAP_ID, "Ids are lowercase letters, digits and dashes, such as limits-epsilon-delta.");

export const mapConceptSchema = z.object({
  id: idSchema,
  title: z.string().trim().min(1).max(200),
  summary: z.string().max(600).optional().describe("One or two sentences on what the concept is."),
  mastery: z.string().max(400).optional().describe("What mastery looks like for this learner's goal, in their terms, such as 'can solve unseen problems' or 'can use it in conversation'."),
  requires: z.array(idSchema).max(20).default([]).describe("Ids of concepts that should come first."),
  cites: z.array(z.string().max(300)).max(20).default([]).describe("Where the source teaches it, as materials citations such as materials/books/intro.epub#chapter=3."),
  bridge: z.boolean().default(false).describe("True for a prerequisite the source assumes but does not teach."),
  chapter: z.string().max(140).optional().describe("The companion-book chapter file under textbook/ that teaches it, once written."),
  status: conceptStatusSchema.default("todo"),
});

export const mapUnitSchema = z.object({
  id: idSchema,
  title: z.string().trim().min(1).max(200),
  concepts: z.array(mapConceptSchema).max(200),
});

export const learningMapObjectSchema = z.object({
  version: z.literal(1).default(1),
  title: z.string().trim().min(1).max(200),
  goal: z.string().max(600).optional(),
  sources: z.array(z.string().max(300)).max(50).default([]).describe("The materials the map was drafted from."),
  units: z.array(mapUnitSchema).max(100),
  updatedAt: z.string().optional(),
});

export const learningMapSchema = learningMapObjectSchema.superRefine((map, context) => {
  const seen = new Set<string>();
  const unitIds = new Set<string>();
  for (const [u, unit] of map.units.entries()) {
    if (unitIds.has(unit.id)) context.addIssue({ code: "custom", path: ["units", u, "id"], message: `Unit id ${unit.id} is used twice.` });
    unitIds.add(unit.id);
    for (const [c, concept] of unit.concepts.entries()) {
      if (seen.has(concept.id)) context.addIssue({ code: "custom", path: ["units", u, "concepts", c, "id"], message: `Concept id ${concept.id} is used twice.` });
      seen.add(concept.id);
    }
  }
  const requires = new Map<string, string[]>();
  for (const [u, unit] of map.units.entries()) {
    for (const [c, concept] of unit.concepts.entries()) {
      requires.set(concept.id, concept.requires);
      for (const need of concept.requires) {
        if (!seen.has(need)) context.addIssue({ code: "custom", path: ["units", u, "concepts", c, "requires"], message: `${concept.id} requires ${need}, which is not in the map.` });
        if (need === concept.id) context.addIssue({ code: "custom", path: ["units", u, "concepts", c, "requires"], message: `${concept.id} cannot require itself.` });
      }
    }
  }
  const cycle = findCycle(requires);
  if (cycle) context.addIssue({ code: "custom", path: ["units"], message: `Prerequisites loop: ${cycle.join(" → ")}.` });
});

export type LearningMap = z.infer<typeof learningMapSchema>;
export type MapConcept = z.infer<typeof mapConceptSchema>;
export type ConceptStatus = z.infer<typeof conceptStatusSchema>;

function findCycle(requires: Map<string, string[]>): string[] | null {
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "visiting") return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, "visiting");
    stack.push(id);
    for (const need of requires.get(id) ?? []) {
      if (!requires.has(need)) continue;
      const found = visit(need);
      if (found) return found;
    }
    stack.pop();
    state.set(id, "done");
    return null;
  };
  for (const id of requires.keys()) {
    const found = visit(id);
    if (found) return found;
  }
  return null;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const code = Object.getOwnPropertyDescriptor(error, "code")?.value;
  return typeof code === "string" ? code : undefined;
}

export async function readLearningMap(root: string): Promise<LearningMap | null> {
  let text: string;
  try {
    text = await readFile(join(root, MAP_FILE), "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
  return learningMapSchema.parse(JSON.parse(text));
}

export async function saveLearningMap(root: string, input: unknown, now = new Date()): Promise<LearningMap> {
  const map = learningMapSchema.parse({ ...(typeof input === "object" && input !== null ? input : {}), updatedAt: now.toISOString() });
  await mkdir(join(root, OPENLEARN_DIR), { recursive: true });
  const target = join(root, MAP_FILE);
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(map, null, 2)}\n`, "utf8");
  await rename(temporary, target);
  return map;
}

export async function setConceptStatus(root: string, changes: { id: string; status: ConceptStatus }[], now = new Date()): Promise<LearningMap> {
  const map = await readLearningMap(root);
  if (!map) throw new Error("This course has no learning map yet.");
  const wanted = new Map(changes.map((change) => [change.id, change.status]));
  const found = new Set<string>();
  for (const unit of map.units) {
    for (const concept of unit.concepts) {
      const status = wanted.get(concept.id);
      if (status) {
        concept.status = status;
        found.add(concept.id);
      }
    }
  }
  const missing = [...wanted.keys()].filter((id) => !found.has(id));
  if (missing.length) throw new Error(`Not in the map: ${missing.join(", ")}.`);
  return saveLearningMap(root, map, now);
}

export function shareableMap(map: LearningMap): LearningMap {
  const { goal: _goal, updatedAt: _updated, ...rest } = map;
  return { ...rest, units: map.units.map((unit) => ({ ...unit, concepts: unit.concepts.map((concept) => ({ ...concept, status: "todo" as const })) })) };
}

export type MapConceptView = MapConcept & { unit: string; level?: number; target?: number; ready: boolean };

function normalized(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

async function tutorLevels(root: string): Promise<Map<string, { level: number; target: number }>> {
  const levels = new Map<string, { level: number; target: number }>();
  const folder = join(root, OPENLEARN_DIR, "tutor");
  const names: string[] = await readdir(folder).catch(() => []);
  for (const name of names.filter((entry) => entry.endsWith(".json"))) {
    const parsed = tutorProgressSchema.safeParse(JSON.parse(await readFile(join(folder, name), "utf8").catch(() => "null")));
    if (!parsed.success) continue;
    for (const skill of parsed.data.subskills) levels.set(normalized(skill.name), { level: skill.level, target: parsed.data.target });
  }
  return levels;
}

export async function mapView(root: string): Promise<{ map: LearningMap; concepts: MapConceptView[]; next: string[] } | null> {
  const map = await readLearningMap(root);
  if (!map) return null;
  const levels = await tutorLevels(root);
  const statusOf = new Map(map.units.flatMap((unit) => unit.concepts.map((concept) => [concept.id, concept.status] as const)));
  const concepts = map.units.flatMap((unit) => unit.concepts.map((concept): MapConceptView => {
    const progress = levels.get(normalized(concept.id)) ?? levels.get(normalized(concept.title));
    const ready = concept.requires.every((need) => {
      const status = statusOf.get(need);
      return status === "done" || status === "skip";
    });
    return { ...concept, unit: unit.id, ready, ...(progress ? { level: progress.level, target: progress.target } : {}) };
  }));
  const next = concepts.filter((concept) => concept.ready && (concept.status === "todo" || concept.status === "learning")).slice(0, 5).map((concept) => concept.id);
  return { map, concepts, next };
}

export function mapSummary(view: Awaited<ReturnType<typeof mapView>>): string {
  if (!view) return "";
  const counts = { todo: 0, learning: 0, done: 0, skip: 0 };
  for (const concept of view.concepts) counts[concept.status] += 1;
  const title = (id: string) => view.concepts.find((concept) => concept.id === id)?.title ?? id;
  return [
    `## Learning map: ${view.map.title}`,
    view.map.goal ? `Goal: ${view.map.goal}` : "",
    `${view.concepts.length} concepts: ${counts.done} done, ${counts.learning} learning, ${counts.todo} to do, ${counts.skip} skipped.`,
    view.next.length ? `Ready next: ${view.next.map(title).join("; ")}.` : "",
  ].filter(Boolean).join("\n");
}
