import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyCanvasOps } from "@openwork/learn-mcp";
import { editScene, readScene, writeScene } from "../src/openlearn/canvas-store.js";
import { readPins, writePins } from "../src/openlearn/pins.js";

test("the student can dismiss anything on the canvas, undo it, place pinned things and move them", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-edit-"));
  const start = applyCanvasOps(await readScene(root, "main"), [{ op: "add", object: { id: "note", type: "text", x: 40, y: 40, text: "Patches are tokens", name: "the note" } }]);
  await writeScene(root, start.scene);
  const dismissed = await editScene(root, "main", { kind: "dismiss", id: "note" });
  assert.equal(dismissed.scene.objects.length, 0);
  assert.equal(dismissed.removed?.id, "note");
  const restored = await editScene(root, "main", { kind: "restore", object: dismissed.removed });
  assert.deepEqual(restored.scene.objects.map((object) => object.id), ["note"]);
  const placed = await editScene(root, "main", { kind: "place", item: { type: "app", appId: "running-textbook" }, name: "Textbook" });
  assert.equal(placed.added?.type, "app");
  assert.equal(placed.added?.owner, "student");
  assert.ok((placed.added?.x ?? 0) > 360);
  const moved = await editScene(root, "main", { kind: "move", id: placed.added?.id ?? "", x: 100.4, y: 300 });
  assert.equal(moved.scene.objects.find((object) => object.id === placed.added?.id)?.x, 100);
  await assert.rejects(editScene(root, "main", { kind: "dismiss", id: "gone" }), /no longer on the canvas/);
});

test("pins start empty, keep their order, drop duplicates and refuse unknown kinds", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-pins-"));
  assert.deepEqual(await readPins(root), []);
  assert.deepEqual(await writePins(root, { pins: ["section:book", "app:explorer", "section:book", "artifact:file:artifacts/video/a.mp4"] }), ["section:book", "app:explorer", "artifact:file:artifacts/video/a.mp4"]);
  assert.deepEqual(await readPins(root), ["section:book", "app:explorer", "artifact:file:artifacts/video/a.mp4"]);
  await assert.rejects(writePins(root, { pins: ["shell:rm"] }));
});
