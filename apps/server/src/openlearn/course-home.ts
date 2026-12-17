import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { readRecentActivity } from "./course-state.js";
import { mapView } from "./learning-map.js";
import { ARTIFACTS_DIR, artifactFileKind, listRules, ontologySummary, readNodes, syncOntology, type OntologyNode, type OntologySummary, type Rule } from "./ontology.js";

export type HomeConcept = { id: string; title: string; status: string; ready: boolean; chapter?: string; summary?: string; grounded: boolean; cites: string[] };
export type HomeArtifact = { id: string; artifact: string; title: string; detail: Record<string, unknown>; updatedAt: string };
export type HomeThread = { summary: string; at: string; surface: string };
export type CourseHome = {
  concepts: HomeConcept[];
  pickUp: HomeConcept | null;
  threads: HomeThread[];
  rules: Rule[];
  made: HomeArtifact[];
  sources: { path: string; title: string; type: string }[];
  graph: OntologySummary;
};

const MADE_KINDS = new Set(["app", "media", "deck", "canvas", "file"]);

function artifactOf(node: OntologyNode): HomeArtifact {
  return { id: node.id, artifact: typeof node.detail.artifact === "string" ? node.detail.artifact : "file", title: node.title, detail: node.detail, updatedAt: node.updatedAt };
}

export async function courseArtifacts(root: string, now = new Date()): Promise<HomeArtifact[]> {
  await syncOntology(root, now);
  return (await readNodes(root, "artifact")).map(artifactOf).filter((artifact) => MADE_KINDS.has(artifact.artifact)).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export async function courseHome(root: string, now = new Date()): Promise<CourseHome> {
  await syncOntology(root, now);
  const [view, recent, rules, artifacts, sources, graph, conceptNodes] = await Promise.all([
    mapView(root).catch(() => null),
    readRecentActivity(root, 60).catch(() => []),
    listRules(root),
    readNodes(root, "artifact"),
    readNodes(root, "source"),
    ontologySummary(root),
    readNodes(root, "concept"),
  ]);
  const grounded = new Map(conceptNodes.map((node) => [node.id.slice("concept:".length), node.detail.grounded === true]));
  const concepts: HomeConcept[] = (view?.concepts ?? []).filter((concept) => concept.status !== "skip").map((concept) => ({
    id: concept.id,
    title: concept.title,
    status: concept.status,
    ready: concept.ready,
    ...(concept.chapter ? { chapter: concept.chapter } : {}),
    ...(concept.summary ? { summary: concept.summary } : {}),
    grounded: grounded.get(concept.id) ?? false,
    cites: concept.cites,
  }));
  const pickUp = concepts.find((concept) => concept.status === "learning") ?? concepts.find((concept) => concept.id === view?.next[0]) ?? null;
  const threads = recent.filter((event) => event.kind === "tutor" || event.kind === "lesson" || event.kind === "board").reverse().slice(0, 6)
    .map((event) => ({ summary: event.summary.replace(/^Studio chat: /, ""), at: event.at, surface: event.surface }));
  const made = artifacts.map(artifactOf).filter((artifact) => MADE_KINDS.has(artifact.artifact) && !(artifact.artifact === "canvas" && artifact.detail.revision === 0)).slice(0, 12);
  return {
    concepts,
    pickUp,
    threads,
    rules,
    made,
    sources: sources.map((node) => ({ path: typeof node.detail.path === "string" ? node.detail.path : node.id.slice("source:".length), title: node.title, type: typeof node.detail.type === "string" ? node.detail.type : "document" })),
    graph,
  };
}

const MIME: Record<string, string> = {
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/mp4",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", flac: "audio/flac", opus: "audio/ogg",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  pdf: "application/pdf", md: "text/plain; charset=utf-8", txt: "text/plain; charset=utf-8",
};

export async function readArtifactFile(root: string, path: string): Promise<{ bytes: Uint8Array; type: string; kind: string }> {
  if (!path.startsWith(`${ARTIFACTS_DIR}/`) || path.includes("\0")) throw new Error(`${JSON.stringify(path)} is not under ${ARTIFACTS_DIR}/.`);
  const realRoot = await realpath(root);
  const real = await realpath(resolve(realRoot, ...path.split("/")));
  const inside = relative(resolve(realRoot, ARTIFACTS_DIR), real);
  if (inside.startsWith("..") || isAbsolute(inside)) throw new Error("That file is outside artifacts/.");
  const info = await lstat(real);
  if (!info.isFile()) throw new Error(`${path} is not a file.`);
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return { bytes: await readFile(real), type: MIME[extension] ?? "application/octet-stream", kind: artifactFileKind(path) };
}
