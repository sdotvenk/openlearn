import { lstat, readFile, realpath } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { encode as encodePng } from "fast-png";
import { withPdfDocument } from "../pdf-attachments/pdfium.js";
import { elementRange, listChapters, readChapter } from "./book.js";
import { MATERIALS_DIR } from "./course.js";
import { IMAGE_EXTENSIONS, loadIndex, outlineOf, readUnit, searchIndex, tokenize } from "./materials.js";

export type BookSection = { olId: string; level: 2 | 3; number: string; title: string };
export type IndexEntry = { olId: string; number: string; label: string; tex?: string; section: string };
export type BookIndex = { name: string; entries: IndexEntry[] };
export type BookChapter = { file: string; number: number; title: string; sections: BookSection[]; indexes: BookIndex[] };
type Block = { file: string; chapter: string; olId: string; tag: string; text: string; section: string; sectionNumber: string; index?: string; entry?: IndexEntry };

export type BookHit = { kind: "chapter" | "section" | "entry" | "passage"; file: string; olId: string; chapter: string; number: string; title: string; snippet: string; index?: string; label?: string; tex?: string };
export type MaterialHit = { path: string; locator: string; label: string; snippet: string };
export type MaterialFile = { path: string; name: string; folder: string; kind: "pdf" | "slides" | "document" | "image" | "text"; units: { locator: string; label: string }[]; note?: string };

const BLOCK_OPEN = /<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*\bdata-ol-id=["']([A-Za-z0-9_-]{1,80})["'][^>]*>/g;
const TEX = /\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)/;
const ATTRIBUTE = (name: string) => new RegExp(`\\b${name}=(?:"([^"]{1,80})"|'([^']{1,80})')`);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'", apos: "'", nbsp: " " };
const MAX_PAGE_CACHE = 48;
const pageCache = new Map<string, Uint8Array>();

function decode(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_match, name: string) => ENTITIES[name] ?? "");
}

function plain(fragment: string): string {
  return decode(fragment.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function attribute(tag: string, name: string): string | undefined {
  const match = ATTRIBUTE(name).exec(tag);
  const value = decode(match?.[1] ?? match?.[2] ?? "").trim();
  return value || undefined;
}

function chapterBlocks(file: string, chapter: string, number: number, html: string): { blocks: Block[]; sections: BookSection[]; indexes: BookIndex[] } {
  const blocks: Block[] = [];
  const sections: BookSection[] = [];
  const indexes: BookIndex[] = [];
  let major = 0;
  let minor = 0;
  let section = chapter;
  let sectionNumber = String(number);
  for (const open of html.matchAll(BLOCK_OPEN)) {
    const tag = (open[1] ?? "").toLowerCase();
    const olId = open[2] ?? "";
    const range = elementRange(html, olId);
    if (!range || range.start !== open.index) continue;
    const inner = html.slice(range.start + open[0].length, range.end);
    if (/data-ol-id=/.test(inner)) continue;
    const text = plain(inner);
    if (tag === "h2" || tag === "h3") {
      if (tag === "h2") {
        major += 1;
        minor = 0;
        sectionNumber = `${number}.${major}`;
      } else {
        minor += 1;
        sectionNumber = `${number}.${Math.max(major, 1)}.${minor}`;
      }
      section = text;
      sections.push({ olId, level: tag === "h2" ? 2 : 3, number: sectionNumber, title: text });
    }
    const name = attribute(open[0], "data-ol-index");
    if (!name) {
      blocks.push({ file, chapter, olId, tag, text, section, sectionNumber });
      continue;
    }
    let list = indexes.find((entry) => entry.name === name);
    if (!list) {
      list = { name, entries: [] };
      indexes.push(list);
    }
    const math = TEX.exec(decode(inner.replace(/<[^>]+>/g, "")));
    const tex = (math?.[1] ?? math?.[2] ?? math?.[3] ?? "").trim();
    const label = attribute(open[0], "data-ol-label") ?? (tex ? "" : text.slice(0, 120));
    const entry: IndexEntry = { olId, number: `${number}.${list.entries.length + 1}`, label, ...(tex && !attribute(open[0], "data-ol-label") ? { tex } : {}), section };
    list.entries.push(entry);
    blocks.push({ file, chapter, olId, tag, text, section, sectionNumber, index: name, entry });
  }
  return { blocks, sections, indexes };
}

async function readBook(root: string): Promise<{ chapters: BookChapter[]; blocks: Block[] }> {
  const listed = await listChapters(root);
  const chapters: BookChapter[] = [];
  const blocks: Block[] = [];
  for (const [index, entry] of listed.entries()) {
    const html = await readChapter(root, entry.file).catch(() => "");
    const parsed = chapterBlocks(entry.file, entry.title, index + 1, html);
    chapters.push({ file: entry.file, number: index + 1, title: entry.title, sections: parsed.sections, indexes: parsed.indexes });
    blocks.push(...parsed.blocks);
  }
  return { chapters, blocks };
}

export async function bookOutline(root: string): Promise<BookChapter[]> {
  return (await readBook(root)).chapters;
}

function snippet(text: string, terms: string[], width = 180): string {
  const lower = text.toLowerCase();
  const at = terms.map((term) => lower.indexOf(term)).filter((found) => found >= 0).sort((left, right) => left - right)[0] ?? 0;
  const start = Math.max(0, at - Math.floor(width / 3));
  const end = Math.min(text.length, start + width);
  return `${start > 0 ? "… " : ""}${text.slice(start, end).trim()}${end < text.length ? " …" : ""}`;
}

function scoreOf(haystack: string, terms: string[], phrase: string): number {
  const tokens = tokenize(haystack);
  let score = 0;
  for (const term of terms) {
    const count = tokens.filter((token) => token.startsWith(term)).length;
    if (count === 0) return 0;
    score += 1 + Math.log(count);
  }
  return phrase && haystack.toLowerCase().includes(phrase) ? score * 1.6 : score;
}

export async function searchCourse(root: string, query: string): Promise<{ book: BookHit[]; materials: MaterialHit[] }> {
  const terms = [...new Set(tokenize(query))];
  const phrase = query.trim().toLowerCase();
  if (!terms.length) return { book: [], materials: [] };
  const { chapters, blocks } = await readBook(root);
  const hits: (BookHit & { score: number })[] = [];
  for (const chapter of chapters) {
    const score = scoreOf(chapter.title, terms, phrase);
    if (score) hits.push({ kind: "chapter", file: chapter.file, olId: "", chapter: chapter.title, number: String(chapter.number), title: chapter.title, snippet: "", score: score * 4 });
  }
  for (const [position, block] of blocks.entries()) {
    if (block.tag === "h2" || block.tag === "h3") {
      const score = scoreOf(block.text, terms, phrase);
      if (score) hits.push({ kind: "section", file: block.file, olId: block.olId, chapter: block.chapter, number: block.sectionNumber, title: block.text, snippet: "", score: score * 3 });
      continue;
    }
    if (block.index && block.entry) {
      const before = blocks.at(position - 1);
      const context = `${block.index} ${block.section} ${block.entry.label} ${before?.file === block.file ? before.text : ""} ${block.text}`;
      const score = scoreOf(context, terms, phrase);
      if (score) hits.push({ kind: "entry", file: block.file, olId: block.olId, chapter: block.chapter, number: block.entry.number, title: block.section, index: block.index, label: block.entry.label, ...(block.entry.tex ? { tex: block.entry.tex } : {}), snippet: snippet(block.text, terms), score: score * 2 });
      continue;
    }
    const score = scoreOf(`${block.section} ${block.text}`, terms, phrase);
    if (score) hits.push({ kind: "passage", file: block.file, olId: block.olId, chapter: block.chapter, number: block.sectionNumber, title: block.section, snippet: snippet(block.text, terms), score });
  }
  hits.sort((left, right) => right.score - left.score);
  const index = await loadIndex(root);
  const materials = searchIndex(index, query, { limit: 30 })
    .filter((hit) => hit.path.startsWith(`${MATERIALS_DIR}/`))
    .slice(0, 8)
    .map((hit) => ({ path: hit.path, locator: hit.locator, label: hit.label, snippet: hit.snippet.length > 220 ? `${hit.snippet.slice(0, 220)} …` : hit.snippet }));
  return { book: hits.slice(0, 24).map(({ score: _score, ...hit }) => hit), materials };
}

function kindOf(path: string): MaterialFile["kind"] {
  const extension = extname(path).toLowerCase();
  if (extension === ".pdf") return "pdf";
  if (extension === ".pptx") return "slides";
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (extension === ".docx" || extension === ".epub" || extension === ".html" || extension === ".htm" || extension === ".xhtml") return "document";
  return "text";
}

export async function listMaterials(root: string): Promise<MaterialFile[]> {
  const index = await loadIndex(root);
  return Object.entries(index.files)
    .filter(([path]) => path.startsWith(`${MATERIALS_DIR}/`))
    .sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true }))
    .map(([path, file]) => {
      const parts = path.split("/");
      const units = file.error || !file.chunks.length ? [] : outlineOf(index, path).units.map((unit) => ({ locator: unit.locator, label: unit.label }));
      return { path, name: parts.at(-1) ?? path, folder: parts.slice(1, -1).join("/"), kind: kindOf(path), units, ...(file.error ? { note: file.error } : file.needsTranscription ? { note: "not transcribed" } : {}) };
    });
}

async function materialBytes(root: string, path: string): Promise<Uint8Array> {
  const index = await loadIndex(root);
  if (!path.startsWith(`${MATERIALS_DIR}/`) || !index.files[path]) throw new Error(`${JSON.stringify(path)} is not a course file.`);
  const realRoot = await realpath(root);
  const real = await realpath(resolve(realRoot, ...path.split("/")));
  const inside = relative(realRoot, real);
  if (inside.startsWith("..") || isAbsolute(inside)) throw new Error("That file links outside the course.");
  const info = await lstat(real);
  if (!info.isFile()) throw new Error(`${path} is not a file.`);
  return readFile(real);
}

export async function materialUnit(root: string, path: string, locator: string): Promise<{ label: string; text: string }> {
  const index = await loadIndex(root);
  if (!path.startsWith(`${MATERIALS_DIR}/`)) throw new Error(`${JSON.stringify(path)} is not a course file.`);
  const unit = readUnit(index, path, locator).units[0];
  return { label: unit?.label ?? locator, text: unit?.text ?? "" };
}

export async function materialPage(root: string, path: string, page: number): Promise<Uint8Array> {
  if (kindOf(path) !== "pdf") throw new Error("Only PDF pages can be shown as pictures.");
  return pdfPagePng(await materialBytes(root, path), path, page);
}

export async function pdfPagePng(bytes: Uint8Array, path: string, page: number): Promise<Uint8Array> {
  const key = `${path}:${bytes.byteLength}:${page}`;
  const cached = pageCache.get(key);
  if (cached) return cached;
  const bitmap = await withPdfDocument(bytes, (document) => document.renderPage(page, 1400));
  const rgb = new Uint8Array(bitmap.width * bitmap.height * 3);
  for (let source = 0, target = 0; source < bitmap.bgra.length; source += 4, target += 3) {
    rgb[target] = bitmap.bgra[source] ?? 0;
    rgb[target + 1] = bitmap.bgra[source + 1] ?? 0;
    rgb[target + 2] = bitmap.bgra[source + 2] ?? 0;
  }
  const png = encodePng({ width: bitmap.width, height: bitmap.height, data: rgb, channels: 3, depth: 8 });
  pageCache.set(key, png);
  if (pageCache.size > MAX_PAGE_CACHE) pageCache.delete(pageCache.keys().next().value ?? key);
  return png;
}

export function pdfPageCount(bytes: Uint8Array): Promise<number> {
  return withPdfDocument(bytes, async (document) => document.info.pageCount);
}

export const FILE_TYPES: Record<string, string> = { ".pdf": "application/pdf", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".md": "text/markdown", ".txt": "text/plain", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

export async function materialFile(root: string, path: string): Promise<{ bytes: Uint8Array; type: string; name: string }> {
  return { bytes: await materialBytes(root, path), type: FILE_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream", name: path.split("/").at(-1) ?? "file" };
}
