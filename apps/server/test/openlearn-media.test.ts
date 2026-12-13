import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listMedia, readMedia, saveMedia } from "../src/openlearn/media-store.js";

const LESSON = {
  title: "Limits in five minutes",
  kind: "explainer",
  scenes: [
    {
      id: "hook",
      title: "What is a limit?",
      objects: [
        { id: "t", type: "text", x: 80, y: 60, text: "What is a limit?", size: 48 },
        { id: "eq", type: "math", x: 80, y: 200, latex: "\\lim_{x\\to 2} \\frac{x^2-4}{x-2}" },
      ],
      lines: [{ text: "Here is a function with a hole." }, { text: "What happens near x equals two?", show: ["eq"], highlight: ["eq"] }],
      cite: ["textbook/01-limits.html#intro"],
    },
  ],
};

test("lessons save with ids from their titles, keep history and list their length", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-media-"));
  try {
    const saved = await saveMedia(root, LESSON, new Date("2026-12-13T12:00:00Z"));
    assert.ok(saved.ok);
    assert.equal(saved.media.id, "limits-in-five-minutes");
    assert.equal(saved.media.voices.A, "Narrator");
    const again = await saveMedia(root, { ...LESSON, id: "limits-in-five-minutes" }, new Date("2026-12-13T13:00:00Z"));
    assert.ok(again.ok);
    assert.equal(again.media.createdAt, "2026-12-13T12:00:00.000Z");
    assert.equal((await readdir(join(root, ".openlearn", "history", "media", "limits-in-five-minutes"))).length, 1);
    assert.deepEqual((await listMedia(root)).map(({ id, kind, scenes, minutes }) => ({ id, kind, scenes, minutes })), [{ id: "limits-in-five-minutes", kind: "explainer", scenes: 1, minutes: 1 }]);
    assert.equal((await readMedia(root, "limits-in-five-minutes"))?.scenes[0]?.lines[1]?.show[0], "eq");
    await assert.rejects(readMedia(root, "../x"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("problems name the scene, line and object so the tutor can fix them", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-media-bad-"));
  try {
    const bad = await saveMedia(root, {
      ...LESSON,
      scenes: [{ ...LESSON.scenes[0], objects: [...(LESSON.scenes[0]?.objects ?? []), { id: "far", type: "text", x: 1700, y: 20, text: "off frame" }], lines: [{ text: "Look", show: ["eqq"] }, { speaker: "B", text: "Hi" }] }],
    });
    assert.ok(!bad.ok);
    assert.deepEqual(bad.problems, [
      "scenes[0] (hook): far sits outside the 1600x900 frame.",
      "scenes[0] (hook) line 0: no object eqq; objects are t, eq, far.",
      "scenes[0] (hook) line 1: only audio overviews use speaker B.",
    ]);
    const shape = await saveMedia(root, { title: "x", kind: "video", scenes: [] });
    assert.ok(!shape.ok && shape.problems.some((problem) => problem.startsWith("kind:")));
    assert.deepEqual(await listMedia(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
