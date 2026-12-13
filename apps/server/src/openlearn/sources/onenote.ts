import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "../course-state.js";
import { safeName } from "./canvas.js";
import type { Fetch, OneNoteSource, SyncResult } from "./store.js";

const LOGIN = "https://login.microsoftonline.com";
const GRAPH = "https://graph.microsoft.com/v1.0";
const SCOPE = "Notes.Read offline_access";
const MANIFEST = join(".openlearn", "sources", "onenote-pages.json");
const MAX_PAGES = 1_000;
const TENANT = /^[A-Za-z0-9.-]{1,100}$/;

const deviceCodeSchema = z.object({ device_code: z.string(), user_code: z.string(), verification_uri: z.string(), expires_in: z.number(), interval: z.number().default(5) });
const tokenSchema = z.object({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number() });
const tokenErrorSchema = z.object({ error: z.string(), error_description: z.string().optional() });
const listSchema = z.object({ value: z.array(z.record(z.string(), z.unknown())), "@odata.nextLink": z.string().optional() });
const namedSchema = z.object({ id: z.string(), displayName: z.string() });
const pageSchema = z.object({ id: z.string(), title: z.string().nullish(), lastModifiedDateTime: z.string(), contentUrl: z.string() });
const manifestSchema = z.record(z.string(), z.object({ modified: z.string(), path: z.string() }));

function tenantOf(source: OneNoteSource): string {
  if (!TENANT.test(source.tenant)) throw new Error("The Microsoft tenant is not valid.");
  return source.tenant;
}

async function form(fetch: Fetch, url: string, body: Record<string, string>): Promise<{ ok: boolean; data: unknown }> {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  return { ok: response.ok, data: await response.json().catch(() => null) };
}

export async function startDeviceCode(fetch: Fetch, source: OneNoteSource, now = Date.now()): Promise<OneNoteSource> {
  const result = await form(fetch, `${LOGIN}/${tenantOf(source)}/oauth2/v2.0/devicecode`, { client_id: source.clientId, scope: SCOPE });
  const parsed = deviceCodeSchema.safeParse(result.data);
  if (!parsed.success) throw new Error(tokenErrorSchema.safeParse(result.data).data?.error_description ?? "Microsoft did not start the sign-in. Check the application (client) id.");
  return { ...source, pending: { deviceCode: parsed.data.device_code, userCode: parsed.data.user_code, verificationUri: parsed.data.verification_uri, expiresAt: now + parsed.data.expires_in * 1000, interval: parsed.data.interval } };
}

export async function pollDeviceCode(fetch: Fetch, source: OneNoteSource, now = Date.now()): Promise<{ source: OneNoteSource; state: "signed-in" | "waiting" | "expired" | "declined" }> {
  const pending = source.pending;
  if (!pending) return { source, state: source.refreshToken ? "signed-in" : "expired" };
  if (now > pending.expiresAt) return { source: { ...source, pending: undefined }, state: "expired" };
  const result = await form(fetch, `${LOGIN}/${tenantOf(source)}/oauth2/v2.0/token`, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: source.clientId, device_code: pending.deviceCode });
  const token = tokenSchema.safeParse(result.data);
  if (result.ok && token.success) return { source: { ...source, pending: undefined, accessToken: token.data.access_token, refreshToken: token.data.refresh_token ?? source.refreshToken, expiresAt: now + token.data.expires_in * 1000 }, state: "signed-in" };
  const error = tokenErrorSchema.safeParse(result.data).data?.error;
  if (error === "authorization_pending" || error === "slow_down") return { source, state: "waiting" };
  if (error === "authorization_declined") return { source: { ...source, pending: undefined }, state: "declined" };
  return { source: { ...source, pending: undefined }, state: "expired" };
}

async function accessToken(fetch: Fetch, source: OneNoteSource, now: number): Promise<OneNoteSource> {
  if (source.accessToken && source.expiresAt && source.expiresAt - 60_000 > now) return source;
  if (!source.refreshToken) throw new Error("OneNote is not signed in. Start the sign-in in the Sources tab.");
  const result = await form(fetch, `${LOGIN}/${tenantOf(source)}/oauth2/v2.0/token`, { grant_type: "refresh_token", client_id: source.clientId, refresh_token: source.refreshToken, scope: SCOPE });
  const token = tokenSchema.safeParse(result.data);
  if (!token.success) throw new Error("Microsoft ended the OneNote sign-in. Sign in again in the Sources tab.");
  return { ...source, accessToken: token.data.access_token, refreshToken: token.data.refresh_token ?? source.refreshToken, expiresAt: now + token.data.expires_in * 1000 };
}

async function graph(fetch: Fetch, token: string, url: string): Promise<Response> {
  if (!url.startsWith(`${GRAPH}/`)) throw new Error("OneNote pointed outside Microsoft Graph.");
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, redirect: "error" });
  if (!response.ok) throw new Error(`Microsoft Graph answered ${response.status} for ${new URL(url).pathname}.`);
  return response;
}

async function graphList<T>(fetch: Fetch, token: string, url: string, schema: z.ZodType<T>, limit: number): Promise<T[]> {
  const items: T[] = [];
  let next: string | undefined = url;
  while (next && items.length < limit) {
    const page = listSchema.parse(await (await graph(fetch, token, next)).json());
    for (const entry of page.value) {
      const parsed = schema.safeParse(entry);
      if (parsed.success) items.push(parsed.data);
    }
    next = page["@odata.nextLink"];
  }
  return items.slice(0, limit);
}

function cleanPage(html: string, title: string): string {
  const body = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const alt = /\balt="([^"]*)"/i.exec(tag)?.[1];
    return alt ? `<p>[Image: ${alt}]</p>` : "<p>[Image]</p>";
  }).replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "<p>[Attachment]</p>").replace(/<script[\s\S]*?<\/script>/gi, "");
  return /<title>/i.test(body) ? body : body.replace(/<head>/i, `<head><title>${title.replace(/</g, "&lt;")}</title>`);
}

export async function syncOneNote(root: string, source: OneNoteSource, fetch: Fetch, now = new Date()): Promise<{ result: SyncResult; source: OneNoteSource }> {
  const signed = await accessToken(fetch, source, now.getTime());
  const token = signed.accessToken ?? "";
  const result: SyncResult = { at: now.toISOString(), ok: true, added: 0, updated: 0, skipped: 0, notes: [] };
  const notebooks = (await graphList(fetch, token, `${GRAPH}/me/onenote/notebooks?$select=id,displayName`, namedSchema, 50))
    .filter((notebook) => !source.notebook || notebook.displayName.toLowerCase() === source.notebook.toLowerCase());
  if (source.notebook && !notebooks.length) result.notes.push(`No notebook named "${source.notebook}".`);
  const manifest = manifestSchema.safeParse(await readJson(join(root, MANIFEST)).catch(() => undefined));
  const known = manifest.success ? manifest.data : {};
  let pages = 0;
  for (const notebook of notebooks) {
    const sections = await graphList(fetch, token, `${GRAPH}/me/onenote/notebooks/${encodeURIComponent(notebook.id)}/sections?$select=id,displayName`, namedSchema, 200);
    for (const section of sections) {
      const entries = await graphList(fetch, token, `${GRAPH}/me/onenote/sections/${encodeURIComponent(section.id)}/pages?$select=id,title,lastModifiedDateTime,contentUrl&$top=100`, pageSchema, MAX_PAGES - pages);
      for (const page of entries) {
        pages += 1;
        if (known[page.id]?.modified === page.lastModifiedDateTime) continue;
        const title = page.title?.trim() || "Untitled page";
        const path = join("materials", "onenote", safeName(notebook.displayName), safeName(section.displayName), `${safeName(title)}-${page.id.slice(-6).replace(/[^A-Za-z0-9]/g, "")}.html`);
        const html = await (await graph(fetch, token, page.contentUrl)).text();
        await mkdir(join(root, path, ".."), { recursive: true });
        await writeFile(join(root, path), cleanPage(html, title));
        if (known[page.id]) result.updated += 1;
        else result.added += 1;
        known[page.id] = { modified: page.lastModifiedDateTime, path };
      }
    }
  }
  if (pages >= MAX_PAGES) result.notes.push(`Stopped at ${MAX_PAGES} pages.`);
  await writeJson(join(root, MANIFEST), known);
  return { result, source: signed };
}
