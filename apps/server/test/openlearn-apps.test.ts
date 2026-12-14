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
