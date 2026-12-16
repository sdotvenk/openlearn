import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { openRuntimeSqliteDatabase } from "../runtime-db.js";
import { listApps } from "./app-store.js";
import { listScenes } from "./canvas-store.js";
import { OPENLEARN_DIR } from "./course.js";
import { readLearnerModel, readRecentActivity, serialized } from "./course-state.js";
import { listDecks } from "./flashcards.js";
import { readLearningMap } from "./learning-map.js";
import { bookOutline, listMaterials } from "./library.js";
import { listMedia } from "./media-store.js";

/**
 * The course as one graph. Sources are the only truth: every concept is
 * grounded when it cites a source that exists. Everything else (chapters,
 * apps, media, decks, canvases, rendered files) is an artifact made from the
 * graph, and the learner's signals (mistakes, preferences) hang off concepts.
 * Rules are the learner's standing instructions and live only here.
 */

export const ONTOLOGY_FILE = join(OPENLEARN_DIR, "ontology.sqlite");
export const ARTIFACTS_DIR = "artifacts";

export const nodeKindSchema = z.enum(["source", "concept", "artifact", "signal"]);
export const edgeKindSchema = z.enum(["cites", "requires", "explains", "made-from", "about"]);
export type NodeKind = z.infer<typeof nodeKindSchema>;
export type EdgeKind = z.infer<typeof edgeKindSchema>;

export type ArtifactKind = "chapter" | "app" | "media" | "deck" | "canvas" | "file";
export type OntologyNode = { id: string; kind: NodeKind; title: string; detail: Record<string, unknown>; updatedAt: string };
export type OntologyEdge = { from: string; to: string; kind: EdgeKind };

export const ruleTextSchema = z.string().trim().min(3).max(400);
export type Rule = { id: string; text: string; createdAt: string };

type Statement = { run: (...params: (string | number | null)[]) => unknown; all: (...params: (string | number | null)[]) => unknown[] };
type Sqlite = { exec: (sql: string) => unknown; prepare: (sql: string) => Statement };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS nodes_kind ON nodes(kind);
CREATE TABLE IF NOT EXISTS edges (src TEXT NOT NULL, dst TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (src, dst, kind));
CREATE INDEX IF NOT EXISTS edges_dst ON edges(dst);
CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY, text TEXT NOT NULL, created_at TEXT NOT NULL);
`;

async function withDb<T>(root: string, task: (db: Sqlite) => T): Promise<T> {
  const path = join(root, ONTOLOGY_FILE);
  return serialized(path, async () => {
    const opened = await openRuntimeSqliteDatabase(path);
    try {
      const db = opened.sqlite as unknown as Sqlite;
      db.exec(SCHEMA);
      return task(db);
    } finally {
      opened.close();
    }
  });
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function toNode(row: unknown): OntologyNode {
  const record = row as Record<string, unknown>;
  let detail: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text(record.detail) || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) detail = parsed as Record<string, unknown>;
  } catch {
    detail = {};
  }
  return { id: text(record.id), kind: nodeKindSchema.parse(record.kind), title: text(record.title), detail, updatedAt: text(record.updated_at) };
}

function toEdge(row: unknown): OntologyEdge {
  const record = row as Record<string, unknown>;
  return { from: text(record.src), to: text(record.dst), kind: edgeKindSchema.parse(record.kind) };
}

/** The source a citation such as materials/books/intro.epub#chapter=3 points at. */
export function citedPath(citation: string): string {
  return citation.split("#")[0]?.trim() ?? "";
}

export type ArtifactFile = { path: string; name: string; kind: "video" | "audio" | "image" | "document" | "other"; bytes: number; updatedAt: string };

const FILE_KINDS: [RegExp, ArtifactFile["kind"]][] = [
  [/\.(mp4|webm|mov|m4v)$/i, "video"],
  [/\.(mp3|wav|ogg|m4a|flac|opus)$/i, "audio"],
  [/\.(png|jpe?g|gif|webp|svg)$/i, "image"],
  [/\.(pdf|html?|md|txt|pptx|docx)$/i, "document"],
];

export function artifactFileKind(name: string): ArtifactFile["kind"] {
  return FILE_KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? "other";
}

/** Files the agent rendered with local tools (ffmpeg, Manim, Blender, Piper) under artifacts/. */
export async function listArtifactFiles(root: string): Promise<ArtifactFile[]> {
  const found: ArtifactFile[] = [];
  const walk = async (folder: string, depth: number): Promise<void> => {
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory() && depth < 3) await walk(path, depth + 1);
      if (!entry.isFile()) continue;
      const info = await stat(join(root, path)).catch(() => null);
      if (info) found.push({ path, name: entry.name, kind: artifactFileKind(entry.name), bytes: info.size, updatedAt: info.mtime.toISOString() });
    }
  };
  await walk(ARTIFACTS_DIR, 0);
  return found.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

type Graph = { nodes: OntologyNode[]; edges: OntologyEdge[] };

/** Reads the course's files into one graph. Pure apart from reading; the caller stores it. */
export async function collectGraph(root: string, now = new Date()): Promise<Graph> {
  const stamp = now.toISOString();
  const [materials, map, chapters, apps, media, decks, scenes, files, learner, recent] = await Promise.all([
    listMaterials(root).catch(() => []),
    readLearningMap(root).catch(() => null),
    bookOutline(root).catch(() => []),
    listApps(root).catch(() => []),
    listMedia(root).catch(() => []),
    listDecks(root, now).catch(() => []),
    listScenes(root).catch(() => []),
    listArtifactFiles(root),
    readLearnerModel(root).catch(() => null),
    readRecentActivity(root, 200).catch(() => []),
  ]);
  const nodes = new Map<string, OntologyNode>();
  const edges: OntologyEdge[] = [];
  const add = (node: Omit<OntologyNode, "updatedAt"> & { updatedAt?: string }) => nodes.set(node.id, { ...node, updatedAt: node.updatedAt ?? stamp });
  const link = (from: string, to: string, kind: EdgeKind) => edges.push({ from, to, kind });

  for (const file of materials) add({ id: `source:${file.path}`, kind: "source", title: file.name, detail: { path: file.path, folder: file.folder, type: file.kind, units: file.units.length } });

  const concepts = map?.units.flatMap((unit) => unit.concepts.map((concept) => ({ ...concept, unit: unit.title }))) ?? [];
  const conceptByTitle = new Map(concepts.map((concept) => [concept.title.toLowerCase(), concept.id]));
  const conceptId = (name: string): string | undefined => {
    const lowered = name.toLowerCase();
    if (concepts.some((concept) => concept.id === lowered)) return lowered;
    return conceptByTitle.get(lowered);
  };
  for (const concept of concepts) {
    const grounded = concept.cites.some((citation) => nodes.has(`source:${citedPath(citation)}`));
    add({ id: `concept:${concept.id}`, kind: "concept", title: concept.title, detail: { unit: concept.unit, status: concept.status, summary: concept.summary, grounded, bridge: concept.bridge, chapter: concept.chapter, cites: concept.cites } });
    for (const need of concept.requires) link(`concept:${concept.id}`, `concept:${need}`, "requires");
    for (const citation of concept.cites) {
      const source = `source:${citedPath(citation)}`;
      if (nodes.has(source)) link(`concept:${concept.id}`, source, "cites");
    }
  }

  for (const chapter of chapters) {
    const id = `artifact:chapter:${chapter.file}`;
    add({ id, kind: "artifact", title: chapter.title, detail: { artifact: "chapter", file: chapter.file, number: chapter.number } });
    for (const concept of concepts.filter((entry) => entry.chapter === chapter.file)) link(id, `concept:${concept.id}`, "explains");
  }
  for (const app of apps.filter((entry) => entry.status === "kept")) {
    const id = `artifact:app:${app.id}`;
    add({ id, kind: "artifact", title: app.title, detail: { artifact: "app", appId: app.id, glyph: app.glyph, origin: app.origin }, updatedAt: app.updatedAt });
    for (const name of app.concepts) {
      const concept = conceptId(name);
      if (concept) link(id, `concept:${concept}`, "explains");
    }
  }
  for (const entry of media) add({ id: `artifact:media:${entry.id}`, kind: "artifact", title: entry.title, detail: { artifact: "media", mediaId: entry.id, type: entry.kind, minutes: entry.minutes }, updatedAt: entry.updatedAt });
  for (const deck of decks) add({ id: `artifact:deck:${deck.id}`, kind: "artifact", title: deck.title, detail: { artifact: "deck", deckId: deck.id, cards: deck.cards, due: deck.due } });
  for (const scene of scenes) add({ id: `artifact:canvas:${scene.id}`, kind: "artifact", title: scene.title, detail: { artifact: "canvas", sceneId: scene.id, revision: scene.revision }, updatedAt: scene.updatedAt ?? stamp });
  for (const file of files) add({ id: `artifact:file:${file.path}`, kind: "artifact", title: file.name, detail: { artifact: "file", path: file.path, type: file.kind, bytes: file.bytes }, updatedAt: file.updatedAt });

  for (const [index, mistake] of (learner?.mistakes ?? []).entries()) {
    const id = `signal:mistake:${index}`;
    add({ id, kind: "signal", title: mistake.text, detail: { signal: "mistake", count: mistake.count, lastSeen: mistake.lastSeen } });
    const concept = mistake.concept ? conceptId(mistake.concept) : undefined;
    if (concept) link(id, `concept:${concept}`, "about");
  }
  for (const [index, preference] of (learner?.preferences ?? []).entries()) add({ id: `signal:preference:${index}`, kind: "signal", title: preference.statement, detail: { signal: "preference", source: preference.source } });

  const touched = new Map<string, number>();
  for (const event of recent) for (const name of event.concepts) {
    const concept = conceptId(name);
    if (concept) touched.set(concept, (touched.get(concept) ?? 0) + 1);
  }
  for (const [concept, count] of touched) {
    const node = nodes.get(`concept:${concept}`);
    if (node) node.detail = { ...node.detail, touched: count };
  }

  const known = new Set(nodes.keys());
  const seen = new Set<string>();
  const kept = edges.filter((edge) => {
    const key = `${edge.from}\0${edge.to}\0${edge.kind}`;
    if (seen.has(key) || !known.has(edge.from) || !known.has(edge.to)) return false;
    seen.add(key);
    return true;
  });
  return { nodes: [...nodes.values()], edges: kept };
}

/** Rebuilds the graph from the course's files. Rules are kept. */
export async function syncOntology(root: string, now = new Date()): Promise<{ nodes: number; edges: number }> {
  const graph = await collectGraph(root, now);
  return withDb(root, (db) => {
    db.exec("BEGIN");
    try {
      db.exec("DELETE FROM edges; DELETE FROM nodes;");
      const node = db.prepare("INSERT INTO nodes (id, kind, title, detail, updated_at) VALUES (?, ?, ?, ?, ?)");
      for (const entry of graph.nodes) node.run(entry.id, entry.kind, entry.title, JSON.stringify(entry.detail), entry.updatedAt);
      const edge = db.prepare("INSERT INTO edges (src, dst, kind) VALUES (?, ?, ?)");
      for (const entry of graph.edges) edge.run(entry.from, entry.to, entry.kind);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return { nodes: graph.nodes.length, edges: graph.edges.length };
  });
}

export function readNodes(root: string, kind?: NodeKind): Promise<OntologyNode[]> {
  return withDb(root, (db) => (kind
    ? db.prepare("SELECT * FROM nodes WHERE kind = ? ORDER BY updated_at DESC, title").all(kind)
    : db.prepare("SELECT * FROM nodes ORDER BY kind, title").all()).map(toNode));
}

/** One node with everything one step away, for the agent to read a small part of the course at a time. */
export function neighbourhood(root: string, query: string): Promise<{ node: OntologyNode; edges: OntologyEdge[]; neighbours: OntologyNode[] } | null> {
  return withDb(root, (db) => {
    const exact = db.prepare("SELECT * FROM nodes WHERE id = ? OR id = ? OR id = ?").all(query, `concept:${query}`, `source:${query}`)[0];
    const row = exact ?? db.prepare("SELECT * FROM nodes WHERE lower(title) LIKE ? ORDER BY kind = 'concept' DESC, length(title) LIMIT 1").all(`%${query.toLowerCase()}%`)[0];
    if (!row) return null;
    const node = toNode(row);
    const edges = db.prepare("SELECT * FROM edges WHERE src = ? OR dst = ?").all(node.id, node.id).map(toEdge);
    const ids = [...new Set(edges.map((edge) => (edge.from === node.id ? edge.to : edge.from)))];
    const neighbours = ids.length ? db.prepare(`SELECT * FROM nodes WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids).map(toNode) : [];
    return { node, edges, neighbours };
  });
}

export type OntologySummary = { sources: number; concepts: number; grounded: number; ungrounded: string[]; artifacts: number; signals: number; rules: number };

export function ontologySummary(root: string): Promise<OntologySummary> {
  return withDb(root, (db) => {
    const count = (kind: NodeKind) => Number((db.prepare("SELECT count(*) AS n FROM nodes WHERE kind = ?").all(kind)[0] as { n?: number } | undefined)?.n ?? 0);
    const concepts = db.prepare("SELECT * FROM nodes WHERE kind = 'concept'").all().map(toNode);
    const ungrounded = concepts.filter((concept) => concept.detail.grounded !== true && concept.detail.bridge !== true).map((concept) => concept.title);
    const rules = Number((db.prepare("SELECT count(*) AS n FROM rules").all()[0] as { n?: number } | undefined)?.n ?? 0);
    return { sources: count("source"), concepts: concepts.length, grounded: concepts.length - ungrounded.length, ungrounded, artifacts: count("artifact"), signals: count("signal"), rules };
  });
}

export function ontologyPromptSummary(summary: OntologySummary): string {
  if (!summary.sources && !summary.concepts) return "";
  return [
    `Course graph: ${summary.sources} sources, ${summary.concepts} concepts (${summary.grounded} grounded in sources), ${summary.artifacts} artifacts.`,
    summary.ungrounded.length ? `Not yet grounded in a source: ${summary.ungrounded.slice(0, 8).join("; ")}. Treat them as unverified until a source backs them.` : "",
  ].filter(Boolean).join("\n");
}

export function listRules(root: string): Promise<Rule[]> {
  return withDb(root, (db) => db.prepare("SELECT * FROM rules ORDER BY created_at").all().map((row) => {
    const record = row as Record<string, unknown>;
    return { id: text(record.id), text: text(record.text), createdAt: text(record.created_at) };
  }));
}

export const MAX_RULES = 40;

export async function addRule(root: string, raw: string, now = new Date()): Promise<Rule> {
  const ruleText = ruleTextSchema.parse(raw);
  return withDb(root, (db) => {
    const existing = db.prepare("SELECT * FROM rules WHERE lower(text) = ?").all(ruleText.toLowerCase())[0] as Record<string, unknown> | undefined;
    if (existing) return { id: text(existing.id), text: text(existing.text), createdAt: text(existing.created_at) };
    const count = Number((db.prepare("SELECT count(*) AS n FROM rules").all()[0] as { n?: number } | undefined)?.n ?? 0);
    if (count >= MAX_RULES) throw new Error(`A course keeps at most ${MAX_RULES} rules. Remove one first.`);
    const rule = { id: randomUUID().slice(0, 8), text: ruleText, createdAt: now.toISOString() };
    db.prepare("INSERT INTO rules (id, text, created_at) VALUES (?, ?, ?)").run(rule.id, rule.text, rule.createdAt);
    return rule;
  });
}

export function removeRule(root: string, id: string): Promise<boolean> {
  return withDb(root, (db) => {
    const found = db.prepare("SELECT id FROM rules WHERE id = ?").all(id).length > 0;
    if (found) db.prepare("DELETE FROM rules WHERE id = ?").run(id);
    return found;
  });
}

export function rulesPrompt(rules: Rule[]): string {
  if (!rules.length) return "";
  return ["The student's standing rules for this course. Follow them in every turn:", ...rules.map((rule) => `- ${rule.text}`)].join("\n");
}
