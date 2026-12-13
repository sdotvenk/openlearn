import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readLearnerModel } from "../src/openlearn/course-state.js";
import { syncCanvas } from "../src/openlearn/sources/canvas.js";
import { mirrorFolder } from "../src/openlearn/sources/folder.js";
import { addFolder, sourcesPath, sourcesStatus, syncSources } from "../src/openlearn/sources/index.js";
import { pollDeviceCode, startDeviceCode, syncOneNote } from "../src/openlearn/sources/onenote.js";
import type { Fetch } from "../src/openlearn/sources/store.js";

const NOW = new Date("2026-12-13T12:00:00Z");

type Call = { url: string; auth: string | null; method: string };
function fakeFetch(routes: Record<string, (url: URL, init?: RequestInit) => Response>): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: Fetch = async (raw, init) => {
    const url = new URL(raw);
    const headers = new Headers(init?.headers);
    calls.push({ url: raw, auth: headers.get("authorization"), method: init?.method ?? "GET" });
    const key = Object.keys(routes).find((pattern) => `${url.origin}${url.pathname}` === pattern || `${url.origin}${url.pathname}${url.search}` === pattern);
    return key ? routes[key]!(url, init) : new Response("not found", { status: 404 });
  };
  return { fetch, calls };
}

const json = (data: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { headers: { "content-type": "application/json", ...headers } });

test("linked folders mirror course files, skip junk, and only copy what changed", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-mirror-"));
  try {
    const source = join(root, "drive");
    await mkdir(join(source, "week1"), { recursive: true });
    await mkdir(join(source, ".git"), { recursive: true });
    await writeFile(join(source, "week1", "slides.pdf"), "pdf");
    await writeFile(join(source, "notes.md"), "# notes");
    await writeFile(join(source, "song.mp3"), "x");
    await writeFile(join(source, ".git", "HEAD"), "ref");
    const dest = join(root, "course", "materials", "linked", "drive");
    assert.deepEqual(await mirrorFolder(source, dest, NOW), { at: NOW.toISOString(), ok: true, added: 2, updated: 0, skipped: 0, notes: [] });
    assert.equal(await readFile(join(dest, "week1", "slides.pdf"), "utf8"), "pdf");
    assert.equal((await mirrorFolder(source, dest, NOW)).added, 0);
    await writeFile(join(source, "notes.md"), "# notes, edited");
    await utimes(join(source, "notes.md"), new Date(), new Date(Date.now() + 5_000));
    assert.equal((await mirrorFolder(source, dest, NOW)).updated, 1);
    assert.equal((await mirrorFolder(join(root, "missing"), dest, NOW)).ok, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("folders must be outside the course, and tokens are stored outside it with private permissions", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-link-"));
  try {
    const course = join(root, "course");
    const drive = join(root, "Google Drive", "CS 61B");
    await mkdir(join(course, "materials"), { recursive: true });
    await mkdir(drive, { recursive: true });
    await writeFile(join(drive, "syllabus.md"), "# Syllabus");
    const context = { config: { configPath: join(root, "config", "server.json") }, workspace: { id: "ws_test", path: course }, fetch: fakeFetch({}).fetch };
    await assert.rejects(addFolder(context, { path: join(course, "materials") }), /outside the course/);
    await assert.rejects(addFolder(context, { path: "relative/path" }), /full path/);
    const added = await addFolder(context, { path: drive });
    assert.equal(added.folders[0]?.label, "cs-61b");
    await assert.rejects(addFolder(context, { path: drive }), /already linked/);
    const path = sourcesPath(context.config, "ws_test");
    assert.ok(!path.startsWith(course));
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    const synced = await syncSources(context, NOW);
    assert.equal(synced.sources.folders[0]?.last?.added, 1);
    assert.equal(await readFile(join(course, "materials", "linked", "cs-61b", "syllabus.md"), "utf8"), "# Syllabus");
    assert.ok(synced.indexed && synced.indexed.files >= 1);
    assert.equal((await sourcesStatus(context)).folders.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Canvas sync saves the syllabus, assignments and files, adds deadlines, and keeps the token on the Canvas host", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-canvas-"));
  try {
    const base = "https://school.instructure.com";
    const { fetch, calls } = fakeFetch({
      [`${base}/api/v1/courses/42`]: () => json({ name: "CS 61B", syllabus_body: "<p>Weekly quizzes.</p>" }),
      [`${base}/api/v1/courses/42/assignments`]: (url) => url.searchParams.get("page") === "2"
        ? json([{ id: 2, name: "Midterm 1", due_at: "2027-01-20T17:00:00Z" }])
        : json([{ id: 1, name: "Project 1", due_at: "2026-12-01T17:00:00Z", points_possible: 10, description: "<p>Build a list</p>" }], { link: `<${base}/api/v1/courses/42/assignments?page=2>; rel="next"` }),
      [`${base}/api/v1/courses/42/files`]: () => json([{ id: 7, display_name: "Lecture 1.pdf", size: 3, url: `${base}/files/7/download`, updated_at: "2026-12-01T00:00:00Z" }]),
      [`${base}/files/7/download`]: () => new Response(null, { status: 302, headers: { location: "https://cdn.example.com/lecture1" } }),
      ["https://cdn.example.com/lecture1"]: () => new Response("pdf"),
    });
    const source = { baseUrl: base, token: "secret-token", courseId: "42" };
    const result = await syncCanvas(root, source, fetch, NOW);
    assert.equal(result.added, 1);
    assert.match(await readFile(join(root, "materials", "canvas", "syllabus.html"), "utf8"), /Weekly quizzes/);
    assert.match(await readFile(join(root, "materials", "canvas", "assignments.md"), "utf8"), /## Midterm 1[\s\S]*Due: 2027-01-20/);
    assert.equal(await readFile(join(root, "materials", "canvas", "files", "Lecture 1.pdf"), "utf8"), "pdf");
    assert.deepEqual((await readLearnerModel(root)).deadlines, [{ title: "Midterm 1", date: "2027-01-20", kind: "exam" }]);
    assert.equal(calls.find((call) => call.url.startsWith("https://cdn.example.com"))?.auth, null);
    assert.ok(calls.filter((call) => call.url.startsWith(base)).every((call) => call.auth === "Bearer secret-token"));
    assert.equal((await syncCanvas(root, source, fetch, NOW)).added, 0);
    const refused = fakeFetch({ [`${base}/api/v1/courses/42`]: () => new Response("", { status: 401 }) });
    await assert.rejects(syncCanvas(root, source, refused.fetch, NOW), /access token/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("OneNote signs in with a device code and saves pages as HTML without remote images", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-onenote-"));
  try {
    const login = "https://login.microsoftonline.com/common/oauth2/v2.0";
    const graph = "https://graph.microsoft.com/v1.0";
    let tokenCalls = 0;
    const { fetch } = fakeFetch({
      [`${login}/devicecode`]: () => json({ device_code: "dc", user_code: "ABCD-1234", verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: 5 }),
      [`${login}/token`]: () => (tokenCalls++ === 0 ? new Response(JSON.stringify({ error: "authorization_pending" }), { status: 400 }) : json({ access_token: "at", refresh_token: "rt", expires_in: 3600 })),
      [`${graph}/me/onenote/notebooks`]: () => json({ value: [{ id: "nb1", displayName: "Calculus" }, { id: "nb2", displayName: "Other" }] }),
      [`${graph}/me/onenote/notebooks/nb1/sections`]: () => json({ value: [{ id: "s1", displayName: "Week 1" }] }),
      [`${graph}/me/onenote/sections/s1/pages`]: () => json({ value: [{ id: "page-000001", title: "Limits", lastModifiedDateTime: "2026-12-10T00:00:00Z", contentUrl: `${graph}/me/onenote/pages/page-000001/content` }] }),
      [`${graph}/me/onenote/pages/page-000001/content`]: () => new Response(`<html><head></head><body><p>Limit notes</p><img src="${graph}/resources/x" alt="whiteboard sketch"></body></html>`),
    });
    const started = await startDeviceCode(fetch, { clientId: "00000000-0000-0000-0000-000000000000", tenant: "common", notebook: "Calculus" }, 0);
    assert.equal(started.pending?.userCode, "ABCD-1234");
    const waiting = await pollDeviceCode(fetch, started, 1_000);
    assert.equal(waiting.state, "waiting");
    const signed = await pollDeviceCode(fetch, waiting.source, 2_000);
    assert.equal(signed.state, "signed-in");
    assert.equal(signed.source.refreshToken, "rt");
    const synced = await syncOneNote(root, { ...signed.source, expiresAt: NOW.getTime() + 3_600_000 }, fetch, NOW);
    assert.equal(synced.result.added, 1);
    const page = await readFile(join(root, "materials", "onenote", "Calculus", "Week 1", "Limits-000001.html"), "utf8");
    assert.match(page, /<title>Limits<\/title>/);
    assert.match(page, /\[Image: whiteboard sketch\]/);
    assert.doesNotMatch(page, /<img/);
    assert.equal((await syncOneNote(root, { ...signed.source, expiresAt: NOW.getTime() + 3_600_000 }, fetch, NOW)).result.added, 0);
    assert.equal((await pollDeviceCode(fetch, started, 10_000_000)).state, "expired");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
