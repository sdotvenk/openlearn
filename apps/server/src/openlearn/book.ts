import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const TEXTBOOK_DIR = "textbook";
const BOOK_HISTORY_DIR = join(".openlearn", "history", "textbook");
const CHAPTER_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.html$/;
const OL_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function assertChapterFile(file: string): string {
  if (!CHAPTER_FILE.test(file) || file.includes("..")) throw new Error("Chapters are .html files directly under textbook/.");
  return file;
}

function titleOf(html: string, fallback: string): string {
  const match = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html) ?? /<h1[^>]*>([\s\S]{1,300}?)<\/h1>/i.exec(html);
  return match?.[1]?.replace(/<[^>]+>/g, "").trim() || fallback;
}

export async function listChapters(root: string): Promise<{ file: string; title: string }[]> {
  let names: string[];
  try {
    names = await readdir(join(root, TEXTBOOK_DIR));
  } catch {
    return [];
  }
  const chapters = await Promise.all(names.filter((name) => CHAPTER_FILE.test(name)).sort().map(async (file) => ({
    file,
    title: titleOf(await readFile(join(root, TEXTBOOK_DIR, file), "utf8").catch(() => ""), file.replace(/\.html$/, "")),
  })));
  return chapters;
}

export async function readChapter(root: string, file: string): Promise<string> {
  return readFile(join(root, TEXTBOOK_DIR, assertChapterFile(file)), "utf8");
}

export function elementRange(html: string, olId: string): { start: number; end: number } | null {
  if (!OL_ID.test(olId)) return null;
  const open = new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)\\b[^>]*\\bdata-ol-id=["']${olId}["'][^>]*>`, "g").exec(html);
  if (!open || open[1] === undefined) return null;
  const tag = open[1].toLowerCase();
  if (open[0].endsWith("/>") || ["img", "br", "hr", "input"].includes(tag)) return { start: open.index, end: open.index + open[0].length };
  const pattern = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  pattern.lastIndex = open.index + open[0].length;
  let depth = 1;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    if (match[0].endsWith("/>")) continue;
    depth += match[1] === "/" ? -1 : 1;
    if (depth === 0) return { start: open.index, end: match.index + match[0].length };
  }
  return null;
}

export function sectionText(html: string, olId: string, maxChars = 6000): string {
  const range = elementRange(html, olId);
  const slice = range ? html.slice(range.start, range.end) : "";
  return slice.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, maxChars);
}

export function citationsNear(html: string, olId: string): string[] {
  const range = elementRange(html, olId);
  const slice = range ? html.slice(range.start, range.end) : "";
  return [...new Set([...slice.matchAll(/data-cite=["']([^"']{1,300})["']/g)].map((match) => match[1] ?? "").filter(Boolean))].slice(0, 12);
}

export function repairSpecAttributes(html: string): string {
  const opener = /data-spec\s*=\s*'/g;
  let out = "";
  let from = 0;
  for (let match = opener.exec(html); match; match = opener.exec(html)) {
    const start = match.index + match[0].length;
    if (html[start] !== "{" && html[start] !== "[") continue;
    let depth = 0;
    let quoted = false;
    let end = -1;
    for (let index = start; index < html.length; index += 1) {
      const char = html[index];
      if (quoted) {
        if (char === "\\") index += 1;
        else if (char === "\"") quoted = false;
        continue;
      }
      if (char === "\"") quoted = true;
      else if (char === "{" || char === "[") depth += 1;
      else if (char === "}" || char === "]") {
        depth -= 1;
        if (depth === 0) {
          end = index + 1;
          break;
        }
      }
    }
    if (end < 0 || html[end] !== "'") continue;
    const json = html.slice(start, end);
    if (!json.includes("'")) continue;
    out += html.slice(from, start) + json.replace(/'/g, "&#39;");
    from = end;
    opener.lastIndex = end;
  }
  return out + html.slice(from);
}

export function stripActiveContent(fragment: string): string {
  return fragment.replace(/<(iframe|object|embed|base|meta|link)\b[^>]*>/gi, "").replace(/<\/(iframe|object|embed)>/gi, "");
}

export async function keepInBook(root: string, file: string, afterId: string, fragment: string, source: { action: string; from: string }): Promise<{ id: string }> {
  const path = join(root, TEXTBOOK_DIR, assertChapterFile(file));
  const html = await readFile(path, "utf8");
  const bodyEnd = html.search(/<\/body>/i);
  const range = afterId ? elementRange(html, afterId) : { start: 0, end: bodyEnd >= 0 ? bodyEnd : html.length };
  if (!range) throw new Error(`No passage with data-ol-id "${afterId}" in ${file}.`);
  const id = `kept-${randomUUID().slice(0, 8)}`;
  const attr = (value: string) => value.replace(/[^A-Za-z0-9 _.:/#=-]/g, "").slice(0, 120);
  const block = `\n<section data-ol-id="${id}" data-ol-source="kept" data-ol-action="${attr(source.action)}" data-ol-from="${attr(source.from)}" data-ol-kept-at="${new Date().toISOString()}">\n${stripActiveContent(fragment)}\n</section>`;
  const history = join(root, BOOK_HISTORY_DIR, file);
  await mkdir(history, { recursive: true });
  await writeFile(join(history, `${new Date().toISOString().replace(/[:.]/g, "-")}.html`), html);
  const next = html.slice(0, range.end) + block + html.slice(range.end);
  const temporary = `${path}.tmp-${process.pid}-${randomUUID()}`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(temporary, next);
  await rename(temporary, path);
  return { id };
}
