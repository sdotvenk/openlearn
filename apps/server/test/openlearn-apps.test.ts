import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listApps, readApp, readAppState, saveApp, writeAppState } from "../src/openlearn/app-store.js";

const PAGE = "<!doctype html><html><body><p>Pole explorer</p></body></html>";

test("a saved app lists without its page, keeps its first date, and replaces by id", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-apps-"));
  assert.deepEqual(await listApps(root), []);
  const first = await saveApp(root, { id: "pole-explorer", title: "Pole explorer", glyph: "P", html: PAGE });
  assert.deepEqual(first.mounts, ["tab", "beside"]);
  const listed = await listApps(root);
  assert.equal(listed.length, 1);
  assert.equal("html" in (listed[0] ?? {}), false);
  const again = await saveApp(root, { id: "pole-explorer", title: "Poles", glyph: "P", html: PAGE, mounts: ["beside"] });
  assert.equal(again.createdAt, first.createdAt);
  assert.equal((await readApp(root, "pole-explorer"))?.title, "Poles");
});

test("app state round-trips, needs an existing app, and refuses bad ids", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-apps-"));
  await assert.rejects(writeAppState(root, "missing", { score: 1 }), /does not exist/);
  await saveApp(root, { id: "drill", title: "Drill", glyph: "D", html: PAGE });
  assert.equal(await readAppState(root, "drill"), null);
  await writeAppState(root, "drill", { score: 3, of: 5 });
  assert.deepEqual(await readAppState(root, "drill").then((saved) => (saved && typeof saved === "object" && "value" in saved ? saved.value : null)), { score: 3, of: 5 });
  await assert.rejects(writeAppState(root, "../escape", {}), /not valid/);
  await assert.rejects(saveApp(root, { id: "Bad Id", title: "x", glyph: "x", html: PAGE }));
});

test("keeping a canvas app places it on its canvas once, and deleting it takes it off", async () => {
  const { readScene } = await import("../src/openlearn/canvas-store.js");
  const { deleteApp, keepApp } = await import("../src/openlearn/app-store.js");
  const root = await mkdtemp(join(tmpdir(), "openlearn-apps-"));
  const draft = await saveApp(root, { id: "plots", title: "Plots", glyph: "~", html: PAGE });
  assert.equal(draft.status, "draft");
  assert.deepEqual(draft.origin, { kind: "canvas", scene: "main" });
  assert.equal((await readScene(root, "main")).objects.length, 0);
  await keepApp(root, "plots");
  await keepApp(root, "plots");
  const placed = (await readScene(root, "main")).objects.filter((object) => object.type === "app");
  assert.equal(placed.length, 1);
  const edited = await saveApp(root, { id: "plots", title: "Plots v2", glyph: "~", html: PAGE });
  assert.equal(edited.status, "kept");
  await deleteApp(root, "plots");
  assert.equal(await readApp(root, "plots"), null);
  assert.equal((await readScene(root, "main")).objects.length, 0);
});

test("a book app stays off the canvas, and chat reports only apps that changed", async () => {
  const { keepApp } = await import("../src/openlearn/app-store.js");
  const { changedApps, chatPrompt, chatTurnSchema } = await import("../src/openlearn/chat.js");
  const { readScene } = await import("../src/openlearn/canvas-store.js");
  const root = await mkdtemp(join(tmpdir(), "openlearn-apps-"));
  await saveApp(root, { id: "sinc", title: "Sinc", glyph: "S", html: PAGE, origin: { kind: "book", file: "04-fourier.html", olId: "p3" } });
  const before = await listApps(root);
  await keepApp(root, "sinc");
  await saveApp(root, { id: "other", title: "Other", glyph: "O", html: PAGE });
  assert.equal((await readScene(root, "main")).objects.length, 0);
  assert.deepEqual(changedApps(before, await listApps(root)).map((app) => app.id).sort(), ["other", "sinc"]);
  const turn = chatTurnSchema.parse({ text: "plot it", context: { chapter: "04-fourier.html", olId: "p3", selection: "the sinc" } });
  const first = chatPrompt(turn, true);
  assert.match(first, /app_save/);
  assert.match(first, /textbook\/04-fourier.html \(passage p3\)/);
  assert.doesNotMatch(chatPrompt(turn, false), /app_save/);
});
