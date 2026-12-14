import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, sep } from "node:path";
import { extractOfficeText, listZipEntries, readZipEntryData, type ZipEntry } from "@openwork/workbook";
import { looksLikePdf, withPdfDocument } from "../pdf-attachments/pdfium.js";
import { MATERIALS_DIR, OPENLEARN_DIR } from "./course.js";

export const INDEX_FILENAME = "index.json";
export const INDEX_VERSION = 1;
export const MATERIAL_EXTENSIONS = new Set([".pdf", ".pptx", ".docx", ".md", ".markdown", ".txt", ".html", ".htm", ".xhtml", ".epub"]);
export const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".heic", ".heif"]);
export const HEIF_EXTENSIONS = new Set([".heic", ".heif"]);
export const CONVERT_FIRST_EXTENSIONS = new Map([[".one", "export the OneNote section to PDF or Word first"]]);
export const CONVERTED_DIR = "converted";
export const TRANSCRIPTS_DIR = "transcripts";
export const MAX_MATERIAL_BYTES = 64 * 1024 * 1024;
export const MAX_MATERIAL_FILES = 2_000;
export const CHUNK_TARGET_CHARS = 1_600;

export type MaterialUnit = {
  locator: string;
  label: string;
  text: string;
};

export type MaterialChunk = {
  id: string;
  path: string;
  locator: string;
  label: string;
  text: string;
};

export type IndexedFile = {
  sha256: string;
  size: number;
  mtimeMs: number;
  units: number;
  truncated: boolean;
  chunks: MaterialChunk[];
  error?: string;
  transcriptSha256?: string;
  needsTranscription?: boolean;
  viewPath?: string;
};

export type MaterialsIndex = {
  version: number;
  updatedAt: string;
  files: Record<string, IndexedFile>;
};

export type IndexSummary = {
  indexed: string[];
  unchanged: number;
  removed: string[];
  failed: { path: string; error: string }[];
  skipped: { path: string; reason: string }[];
  needsTranscription: { path: string; open: string }[];
  files: number;
  chunks: number;
};

export type SearchHit = {
  citation: string;
  source: "course material" | "study notes";
  path: string;
  locator: string;
  label: string;
  score: number;
  snippet: string;
};

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from", "how", "if", "in", "into", "is", "it",
  "its", "of", "on", "or", "that", "the", "their", "then", "there", "these", "this", "to", "was", "we", "what", "when",
  "where", "which", "who", "why", "will", "with", "you", "your",
]);

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

export function indexPath(workspaceRoot: string): string {
  return join(workspaceRoot, OPENLEARN_DIR, INDEX_FILENAME);
}

export function citationFor(path: string, locator: string): string {
  return `${path}#${locator}`;
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

function markdownUnits(text: string): MaterialUnit[] {
  const units: MaterialUnit[] = [];
  let heading = "Introduction";
  let lines: string[] = [];
  const flush = () => {
    const body = lines.join("\n").trim();
    if (body) units.push({ locator: `section=${units.length + 1}`, label: heading, text: body });
    lines = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const match = /^#{1,3}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) {
      flush();
      heading = match[1];
    }
    lines.push(line);
  }
  flush();
  return units;
}

function plainTextUnits(text: string): MaterialUnit[] {
  return splitLongText(text.replace(/\r\n?/g, "\n").trim()).map((part, index) => ({
    locator: `part=${index + 1}`,
    label: `Part ${index + 1}`,
    text: part,
  }));
}

async function pdfUnits(bytes: Uint8Array): Promise<MaterialUnit[]> {
  if (!looksLikePdf(bytes)) throw new Error("The file does not look like a PDF.");
  return withPdfDocument(bytes, async (document) => {
    const units: MaterialUnit[] = [];
    for (let page = 1; page <= document.info.pageCount; page++) {
      const text = document.pageText(page);
      if (text) units.push({ locator: `page=${page}`, label: `Page ${page}`, text });
    }
    return units;
  });
}

async function pptxUnits(bytes: Uint8Array): Promise<{ units: MaterialUnit[]; truncated: boolean }> {
  const outline = await extractOfficeText("pptx", bytes, { format: "outline" });
  if (outline.kind !== "pptx") throw new Error("Expected a presentation outline.");
  const units = outline.slides.flatMap((slide, index) => {
    const text = [slide.title, ...slide.bullets].filter(Boolean).join("\n").trim();
    if (!text) return [];
    return [{ locator: `slide=${index + 1}`, label: slide.title ? `Slide ${index + 1}: ${slide.title}` : `Slide ${index + 1}`, text }];
  });
  return { units, truncated: outline.truncated };
}

async function docxUnits(bytes: Uint8Array): Promise<{ units: MaterialUnit[]; truncated: boolean }> {
  const outline = await extractOfficeText("docx", bytes, { format: "outline" });
  if (outline.kind !== "docx") throw new Error("Expected a document outline.");
  const units: MaterialUnit[] = [];
  let heading = "Introduction";
  let lines: string[] = [];
  const flush = () => {
    const body = lines.join("\n").trim();
    if (body) units.push({ locator: `section=${units.length + 1}`, label: heading, text: body });
    lines = [];
  };
  for (const paragraph of outline.paragraphs) {
    if (paragraph.heading) {
      flush();
      heading = paragraph.text;
    }
    lines.push(paragraph.text);
  }
  flush();
  return { units, truncated: outline.truncated };
}

function htmlText(html: string): string {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|li|h[1-6]|div|section)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

function headingSections(html: string): { label: string; text: string }[] {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const starts = [...body.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((match) => ({ index: match.index ?? 0, label: htmlText(match[2] ?? "") }));
  const sections: { label: string; text: string }[] = [];
  const lead = htmlText(body.slice(0, starts[0]?.index ?? body.length));
  if (lead) sections.push({ label: "", text: lead });
  starts.forEach((start, position) => {
    const text = htmlText(body.slice(start.index, starts[position + 1]?.index ?? body.length));
    if (text) sections.push({ label: start.label, text });
  });
  return sections;
}

export function htmlUnits(html: string): MaterialUnit[] {
  const units: MaterialUnit[] = [];
  const pattern = /<(section|h[1-3])\b[^>]*\bdata-ol-id=["']([A-Za-z0-9_-]{1,80})["'][^>]*>/gi;
  const starts = [...html.matchAll(pattern)].map((match) => ({ id: match[2] ?? "", index: match.index ?? 0 }));
  if (!starts.length) {
    const title = htmlText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
    return headingSections(html).map((section, index) => ({ locator: `section=${index + 1}`, label: section.label || title || "Introduction", text: section.text }));
  }
  starts.forEach((start, position) => {
    const end = starts[position + 1]?.index ?? html.length;
    const chunk = html.slice(start.index, end);
    const heading = /<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(chunk)?.[1];
    const text = htmlText(chunk);
    if (text) units.push({ locator: `id=${start.id}`, label: heading ? htmlText(heading) : start.id, text });
  });
  return units;
}

const FONT_OBFUSCATION = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);

function xmlAttribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i").exec(tag)?.[2];
}

function decodeEntities(text: string): string {
  return text.replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16))).replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function zipPath(base: string, href: string): string {
  const parts = base.split("/").slice(0, -1);
  for (const segment of decodeURIComponent(href.split("#")[0] ?? "").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/");
}

function epubTitles(navPath: string | undefined, nav: string | null, ncxPath: string | undefined, ncx: string | null): Map<string, string> {
  const titles = new Map<string, string>();
  if (nav && navPath) {
    const toc = /<nav\b[^>]*epub:type=["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(nav)?.[1] ?? nav;
    for (const match of toc.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = xmlAttribute(match[1] ?? "", "href");
      const label = htmlText(match[2] ?? "");
      if (href && label) {
        const file = zipPath(navPath, href);
        if (!titles.has(file)) titles.set(file, label);
      }
    }
  }
  if (ncx && ncxPath) {
    for (const match of ncx.matchAll(/<navPoint\b[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content\b([^>]*)\/?>/gi)) {
      const src = xmlAttribute(match[2] ?? "", "src");
      const label = decodeEntities((match[1] ?? "").trim());
      if (src && label) {
        const file = zipPath(ncxPath, src);
        if (!titles.has(file)) titles.set(file, label);
      }
    }
  }
  return titles;
}

export async function epubUnits(bytes: Uint8Array): Promise<MaterialUnit[]> {
  let entries: ZipEntry[];
  try {
    entries = listZipEntries(bytes);
  } catch (error) {
    throw new Error(`This EPUB could not be opened: ${errorMessage(error)}`);
  }
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const text = async (name: string | undefined): Promise<string | null> => {
    const entry = name ? byName.get(name) : undefined;
    return entry ? new TextDecoder("utf-8").decode(await readZipEntryData(bytes, entry)) : null;
  };
  const encryption = await text("META-INF/encryption.xml");
  if (encryption) {
    const methods = [...encryption.matchAll(/<(?:\w+:)?EncryptionMethod\b([^>]*)>/gi)].map((match) => xmlAttribute(match[1] ?? "", "Algorithm") ?? "");
    if (methods.some((method) => !FONT_OBFUSCATION.has(method))) throw new Error("This EPUB is DRM-protected, so it cannot be read. Use a copy without DRM, such as a PDF or EPUB you are allowed to open.");
  }
  const container = await text("META-INF/container.xml");
  const rootTag = container ? /<rootfile\b[^>]*>/i.exec(container)?.[0] : undefined;
  const opfPath = rootTag ? xmlAttribute(rootTag, "full-path") : undefined;
  const opf = await text(opfPath);
  if (!opf || !opfPath) throw new Error("This EPUB has no package file (META-INF/container.xml does not name one).");
  const manifest = new Map<string, { href: string; type: string; properties: string }>();
  for (const match of opf.matchAll(/<(?:\w+:)?item\b[^>]*>/gi)) {
    const id = xmlAttribute(match[0], "id");
    const href = xmlAttribute(match[0], "href");
    if (id && href) manifest.set(id, { href: zipPath(opfPath, href), type: xmlAttribute(match[0], "media-type") ?? "", properties: xmlAttribute(match[0], "properties") ?? "" });
  }
  const spineTag = /<(?:\w+:)?spine\b[^>]*>/i.exec(opf)?.[0] ?? "";
  const ncxPath = manifest.get(xmlAttribute(spineTag, "toc") ?? "")?.href ?? [...manifest.values()].find((item) => item.type === "application/x-dtbncx+xml")?.href;
  const navPath = [...manifest.values()].find((item) => /\bnav\b/.test(item.properties))?.href;
  const titles = epubTitles(navPath, await text(navPath), ncxPath, await text(ncxPath));
  const spine = [...opf.matchAll(/<(?:\w+:)?itemref\b[^>]*>/gi)].map((match) => manifest.get(xmlAttribute(match[0], "idref") ?? "")).filter((item) => item !== undefined);
  const units: MaterialUnit[] = [];
  let chapter = 0;
  for (const item of spine) {
    if (!/html|xml/.test(item.type) || item.href === navPath) continue;
    const html = await text(item.href);
    if (!html) continue;
    const sections = headingSections(html);
    if (!sections.length) continue;
    chapter += 1;
    const title = titles.get(item.href) || sections.find((section) => section.label)?.label || htmlText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "") || `Chapter ${chapter}`;
    sections.forEach((section, index) => {
      const label = section.label && section.label !== title ? `${title} › ${section.label}` : title;
      units.push({ locator: `chapter=${chapter}&section=${index + 1}`, label, text: section.text });
    });
  }
  if (!units.length) throw new Error("This EPUB has no readable chapters.");
  return units;
}

export async function extractMaterialUnits(path: string, bytes: Uint8Array): Promise<{ units: MaterialUnit[]; truncated: boolean }> {
  const extension = extname(path).toLowerCase();
  if (extension === ".pdf") return { units: await pdfUnits(bytes), truncated: false };
  if (extension === ".pptx") return pptxUnits(bytes);
  if (extension === ".epub") return { units: await epubUnits(bytes), truncated: false };
  if (extension === ".docx") return docxUnits(bytes);
  const text = new TextDecoder("utf-8").decode(bytes);
  if (extension === ".md" || extension === ".markdown") return { units: markdownUnits(text), truncated: false };
  if (extension === ".txt") return { units: plainTextUnits(text), truncated: false };
  if (extension === ".html" || extension === ".htm" || extension === ".xhtml") return { units: htmlUnits(text), truncated: false };
  throw new Error(`Unsupported material type ${JSON.stringify(extension || "(none)")}.`);
}

export function splitLongText(text: string, target = CHUNK_TARGET_CHARS): string[] {
  if (text.length <= target) return text ? [text] : [];
  const parts: string[] = [];
  let current = "";
  for (const paragraph of text.split(/\n{2,}/)) {
    const pieces = paragraph.length > target ? paragraph.match(new RegExp(`[\\s\\S]{1,${target}}(?=\\s|$)|[\\s\\S]{1,${target}}`, "g")) ?? [paragraph] : [paragraph];
    for (const piece of pieces) {
      if (current && current.length + piece.length + 2 > target) {
        parts.push(current.trim());
        current = "";
      }
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function chunkUnits(path: string, units: MaterialUnit[]): MaterialChunk[] {
  return units.flatMap((unit) => splitLongText(unit.text).map((text, index) => ({
    id: `${path}#${unit.locator}:${index + 1}`,
    path,
    locator: unit.locator,
    label: unit.label,
    text,
  })));
}

export function emptyIndex(): MaterialsIndex {
  return { version: INDEX_VERSION, updatedAt: new Date(0).toISOString(), files: {} };
}

export async function loadIndex(workspaceRoot: string): Promise<MaterialsIndex> {
  let text: string;
  try {
    text = await readFile(indexPath(workspaceRoot), "utf8");
  } catch {
    return emptyIndex();
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && "version" in parsed && parsed.version === INDEX_VERSION && "files" in parsed && typeof parsed.files === "object" && parsed.files !== null && "updatedAt" in parsed && typeof parsed.updatedAt === "string") {
      return { version: INDEX_VERSION, updatedAt: parsed.updatedAt, files: Object.fromEntries(Object.entries(parsed.files)) };
    }
  } catch {
    return emptyIndex();
  }
  return emptyIndex();
}

async function saveIndex(workspaceRoot: string, index: MaterialsIndex): Promise<void> {
  const target = indexPath(workspaceRoot);
  await mkdir(join(workspaceRoot, OPENLEARN_DIR), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(index), "utf8");
  await rename(temporary, target);
}

async function listMaterialFiles(workspaceRoot: string, folder: string, skipped: IndexSummary["skipped"]): Promise<string[]> {
  const found: string[] = [];
  const pending = [join(workspaceRoot, folder)];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) break;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const absolute = join(directory, entry.name);
      const path = toPosix(relative(workspaceRoot, absolute));
      if (entry.isSymbolicLink()) {
        skipped.push({ path, reason: "symbolic link" });
      } else if (entry.isDirectory()) {
        pending.push(absolute);
      } else if (entry.isFile()) {
        const extension = extname(entry.name).toLowerCase();
        if (MATERIAL_EXTENSIONS.has(extension) || IMAGE_EXTENSIONS.has(extension)) found.push(path);
        else skipped.push({ path, reason: CONVERT_FIRST_EXTENSIONS.get(extension) ?? "unsupported type" });
      }
    }
  }
  found.sort();
  if (found.length > MAX_MATERIAL_FILES) {
    for (const path of found.slice(MAX_MATERIAL_FILES)) skipped.push({ path, reason: `over the ${MAX_MATERIAL_FILES}-file limit` });
    return found.slice(0, MAX_MATERIAL_FILES);
  }
  return found;
}

export function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extname(path).toLowerCase());
}

export function transcriptPath(workspaceRoot: string, path: string): string {
  return join(workspaceRoot, OPENLEARN_DIR, TRANSCRIPTS_DIR, ...`${path}.md`.split("/"));
}

function splitTranscript(text: string): { source: string | null; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text.replace(/\r\n?/g, "\n"));
  if (!match) return { source: null, body: text };
  const source = /^source_sha256:\s*([0-9a-f]{64})\s*$/m.exec(match[1]);
  return { source: source ? source[1] : null, body: text.replace(/\r\n?/g, "\n").slice(match[0].length) };
}

export type ConvertImage = (source: string, destination: string) => Promise<void>;

async function viewablePath(workspaceRoot: string, path: string, digest: string, convert: ConvertImage): Promise<string> {
  if (!HEIF_EXTENSIONS.has(extname(path).toLowerCase())) return path;
  const relativeTarget = `${OPENLEARN_DIR}/${CONVERTED_DIR}/${path}.${digest.slice(0, 12)}.jpg`;
  const target = join(workspaceRoot, ...relativeTarget.split("/"));
  const existing = await lstat(target).catch(() => null);
  if (!existing?.isFile() || existing.size === 0) {
    await mkdir(dirname(target), { recursive: true });
    await convert(join(workspaceRoot, ...path.split("/")), target);
    const made = await lstat(target).catch(() => null);
    if (!made?.isFile() || made.size === 0) throw new Error("The converter produced no JPEG.");
  }
  return relativeTarget;
}

async function indexImage(workspaceRoot: string, path: string, bytes: Uint8Array, size: number, mtimeMs: number, convert: ConvertImage): Promise<IndexedFile> {
  const digest = sha256(bytes);
  const viewPath = await viewablePath(workspaceRoot, path, digest, convert);
  const base = { sha256: digest, size, mtimeMs, truncated: false, ...(viewPath === path ? {} : { viewPath }) };
  let transcript: string;
  try {
    transcript = await readFile(transcriptPath(workspaceRoot, path), "utf8");
  } catch {
    return { ...base, units: 0, chunks: [], needsTranscription: true };
  }
  const { source, body } = splitTranscript(transcript);
  if (source !== digest || !body.trim()) return { ...base, units: 0, chunks: [], needsTranscription: true };
  const units = markdownUnits(body);
  return { ...base, units: units.length, chunks: chunkUnits(path, units), transcriptSha256: sha256(new TextEncoder().encode(transcript)) };
}

export async function saveTranscript(workspaceRoot: string, path: string, text: string): Promise<{ path: string; transcript: string }> {
  if (!isImagePath(path)) throw new Error(`${JSON.stringify(path)} is not a photo or image (${[...IMAGE_EXTENSIONS].join(", ")}).`);
  if (!text.trim()) throw new Error("The transcript is empty.");
  const absolute = join(workspaceRoot, ...path.split("/"));
  const info = await lstat(absolute);
  if (!info.isFile()) throw new Error(`${JSON.stringify(path)} is not a regular file.`);
  const digest = sha256(await readFile(absolute));
  const target = transcriptPath(workspaceRoot, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, `---\nsource: ${path}\nsource_sha256: ${digest}\n---\n${text.trim()}\n`, "utf8");
  return { path, transcript: toPosix(relative(workspaceRoot, target)) };
}

export async function indexMaterials(workspaceRoot: string, folder = MATERIALS_DIR, convert: ConvertImage = convertHeifWithSystemTools): Promise<{ index: MaterialsIndex; summary: IndexSummary }> {
  const previous = await loadIndex(workspaceRoot);
  const summary: IndexSummary = { indexed: [], unchanged: 0, removed: [], failed: [], skipped: [], needsTranscription: [], files: 0, chunks: 0 };
  const paths = await listMaterialFiles(workspaceRoot, folder, summary.skipped);
  const files: Record<string, IndexedFile> = {};
  for (const [path, file] of Object.entries(previous.files)) {
    if (!path.startsWith(`${folder}/`)) files[path] = file;
  }
  for (const path of paths) {
    const absolute = join(workspaceRoot, ...path.split("/"));
    const info = await lstat(absolute);
    if (info.size > MAX_MATERIAL_BYTES) {
      summary.skipped.push({ path, reason: `larger than ${MAX_MATERIAL_BYTES} bytes` });
      continue;
    }
    const known = previous.files[path];
    if (isImagePath(path)) {
      const bytes = await readFile(absolute);
      let entry: IndexedFile;
      try {
        entry = await indexImage(workspaceRoot, path, bytes, info.size, info.mtimeMs, convert);
      } catch (error) {
        const message = `Could not convert this photo to JPEG (${errorMessage(error)}). Export it as JPEG from the Photos app, or set the iPhone camera to "Most Compatible".`;
        files[path] = { sha256: sha256(bytes), size: info.size, mtimeMs: info.mtimeMs, units: 0, truncated: false, chunks: [], error: message };
        summary.failed.push({ path, error: message });
        continue;
      }
      files[path] = entry;
      if (entry.needsTranscription) summary.needsTranscription.push({ path, open: entry.viewPath ?? path });
      else if (known && known.sha256 === entry.sha256 && known.transcriptSha256 === entry.transcriptSha256) summary.unchanged++;
      else summary.indexed.push(path);
      continue;
    }
    if (known && known.size === info.size && known.mtimeMs === info.mtimeMs) {
      files[path] = known;
      summary.unchanged++;
      continue;
    }
    const bytes = await readFile(absolute);
    const digest = sha256(bytes);
    if (known && known.sha256 === digest) {
      files[path] = { ...known, mtimeMs: info.mtimeMs };
      summary.unchanged++;
      continue;
    }
    try {
      const { units, truncated } = await extractMaterialUnits(path, bytes);
      files[path] = { sha256: digest, size: info.size, mtimeMs: info.mtimeMs, units: units.length, truncated, chunks: chunkUnits(path, units) };
      summary.indexed.push(path);
    } catch (error) {
      files[path] = { sha256: digest, size: info.size, mtimeMs: info.mtimeMs, units: 0, truncated: false, chunks: [], error: errorMessage(error) };
      summary.failed.push({ path, error: errorMessage(error) });
    }
  }
  const current = new Set(paths);
  for (const path of Object.keys(previous.files)) {
    if (path.startsWith(`${folder}/`) && !current.has(path)) summary.removed.push(path);
  }
  const index: MaterialsIndex = { version: INDEX_VERSION, updatedAt: new Date().toISOString(), files };
  summary.files = Object.keys(files).length;
  summary.chunks = Object.values(files).reduce((total, file) => total + file.chunks.length, 0);
  await saveIndex(workspaceRoot, index);
  return { index, summary };
}

function snippetFor(text: string, terms: Set<string>, width = 360): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  }
  const start = Math.max(0, at === -1 ? 0 : at - Math.floor(width / 3));
  const end = Math.min(text.length, start + width);
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "… " : ""}${body}${end < text.length ? " …" : ""}`;
}

export function searchIndex(index: MaterialsIndex, query: string, options: { limit?: number; pathPrefix?: string } = {}): SearchHit[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  const chunks = Object.entries(index.files)
    .filter(([path]) => !options.pathPrefix || path.startsWith(options.pathPrefix))
    .flatMap(([, file]) => file.chunks);
  if (chunks.length === 0) return [];
  const documents = chunks.map((chunk) => tokenize(`${chunk.label}\n${chunk.text}`));
  const averageLength = documents.reduce((total, tokens) => total + tokens.length, 0) / documents.length || 1;
  const documentFrequency = new Map<string, number>();
  for (const tokens of documents) {
    for (const term of new Set(tokens)) {
      if (terms.includes(term)) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  const k1 = 1.2;
  const b = 0.75;
  const scored = chunks.map((chunk, position) => {
    const tokens = documents.at(position) ?? [];
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const frequency = counts.get(term) ?? 0;
      if (frequency === 0) continue;
      const df = documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
      score += idf * (frequency * (k1 + 1)) / (frequency + k1 * (1 - b + b * tokens.length / averageLength));
    }
    return { chunk, score };
  }).filter((entry) => entry.score > 0);
  scored.sort((left, right) => right.score - left.score);
  const termSet = new Set(terms);
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  for (const { chunk, score } of scored) {
    const citation = citationFor(chunk.path, chunk.locator);
    if (seen.has(citation)) continue;
    seen.add(citation);
    hits.push({ citation, source: chunk.path.startsWith(`${MATERIALS_DIR}/`) ? "course material" : "study notes", path: chunk.path, locator: chunk.locator, label: chunk.label, score: Math.round(score * 1000) / 1000, snippet: snippetFor(chunk.text, termSet) });
    if (hits.length >= (options.limit ?? 8)) break;
  }
  return hits;
}

export function outlineOf(index: MaterialsIndex, path: string): { path: string; units: { locator: string; label: string; chars: number }[] } {
  const file = index.files[path];
  if (!file) throw new Error(`${JSON.stringify(path)} is not in the materials index. Run materials_index, or check the path with materials_search.`);
  if (file.error) throw new Error(`${JSON.stringify(path)} could not be read when it was indexed: ${file.error}`);
  const units = new Map<string, { locator: string; label: string; chars: number }>();
  for (const chunk of file.chunks) {
    const existing = units.get(chunk.locator);
    if (existing) existing.chars += chunk.text.length;
    else units.set(chunk.locator, { locator: chunk.locator, label: chunk.label, chars: chunk.text.length });
  }
  return { path, units: [...units.values()] };
}

export function readUnit(index: MaterialsIndex, path: string, locator?: string): { path: string; units: { citation: string; label: string; text: string }[] } {
  const file = index.files[path];
  if (!file) throw new Error(`${JSON.stringify(path)} is not in the materials index. Run materials_index, or check the path with materials_search.`);
  if (file.error) throw new Error(`${JSON.stringify(path)} could not be read when it was indexed: ${file.error}`);
  const grouped = new Map<string, { citation: string; label: string; text: string }>();
  for (const chunk of file.chunks) {
    if (locator && chunk.locator !== locator && !chunk.locator.startsWith(`${locator}&`)) continue;
    const existing = grouped.get(chunk.locator);
    if (existing) existing.text = `${existing.text}\n\n${chunk.text}`;
    else grouped.set(chunk.locator, { citation: citationFor(path, chunk.locator), label: chunk.label, text: chunk.text });
  }
  if (locator && grouped.size === 0) throw new Error(`${JSON.stringify(path)} has no ${JSON.stringify(locator)}. Locators look like page=3, slide=12, section=2, chapter=4 or part=1.`);
  return { path, units: [...grouped.values()] };
}

function run(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(command, args, { timeout: 60_000, windowsHide: true, env: env ? { ...process.env, ...env } : process.env }, (error) => {
      if (error) rejectPromise(error);
      else resolvePromise();
    });
  });
}

const WINDOWS_HEIF_TO_JPEG = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName PresentationCore",
  "$in = [IO.File]::OpenRead($env:OPENLEARN_IMAGE_SOURCE)",
  "try { $decoder = [Windows.Media.Imaging.BitmapDecoder]::Create($in, [Windows.Media.Imaging.BitmapCreateOptions]::None, [Windows.Media.Imaging.BitmapCacheOption]::OnLoad) } finally { $in.Close() }",
  "$encoder = New-Object Windows.Media.Imaging.JpegBitmapEncoder",
  "$encoder.QualityLevel = 90",
  "$encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($decoder.Frames[0]))",
  "$out = [IO.File]::Create($env:OPENLEARN_IMAGE_TARGET)",
  "try { $encoder.Save($out) } finally { $out.Close() }",
].join("; ");

export async function convertHeifWithSystemTools(source: string, destination: string): Promise<void> {
  if (process.platform === "darwin") {
    await run("sips", ["-s", "format", "jpeg", source, "--out", destination]);
    return;
  }
  if (process.platform === "win32") {
    await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_HEIF_TO_JPEG], { OPENLEARN_IMAGE_SOURCE: source, OPENLEARN_IMAGE_TARGET: destination });
    return;
  }
  const failures: string[] = [];
  for (const [command, args] of [["heif-convert", [source, destination]], ["magick", [source, destination]], ["convert", [source, destination]]] satisfies [string, string[]][]) {
    try {
      await run(command, args);
      return;
    } catch (error) {
      failures.push(`${command}: ${errorMessage(error)}`);
    }
  }
  throw new Error(`no HEIC converter found (${failures.join("; ")})`);
}
