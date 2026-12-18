import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertChapterFile, citationsNear, elementRange, keepInBook, listChapters, repairSpecAttributes, sectionText } from "../src/openlearn/book.js";
import { readScene, recordStudentEvent, waitForStudentEvent, writeScene } from "../src/openlearn/canvas-store.js";
import { extractFragment, transformPrompt } from "../src/openlearn/transform.js";
import { spokenText, voicePrompt, voiceTurnSchema } from "../src/openlearn/voice.js";

const CHAPTER = `<!doctype html><html><head><title>Limits</title></head><body>
<section data-ol-id="intro"><h2>Intro</h2><section data-ol-id="inner"><p data-cite="lecture-1.pdf#page=2">A limit describes nearby values.</p></section><p>After inner.</p></section>
<p data-ol-id="next">Next passage.</p>
</body></html>`;

async function course(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "openlearn-book-"));
  await mkdir(join(root, "textbook"), { recursive: true });
  await writeFile(join(root, "textbook", "01-limits.html"), CHAPTER);
  return root;
}

test("passages are found by data-ol-id, including nested sections of the same tag", () => {
  const range = elementRange(CHAPTER, "intro");
  assert.ok(range);
  assert.ok(CHAPTER.slice(range.start, range.end).endsWith("<p>After inner.</p></section>"));
  assert.equal(sectionText(CHAPTER, "inner"), "A limit describes nearby values.");
  assert.deepEqual(citationsNear(CHAPTER, "intro"), ["lecture-1.pdf#page=2"]);
  assert.equal(elementRange(CHAPTER, "missing"), null);
  assert.equal(elementRange(CHAPTER, "bad id\"]"), null);
  assert.throws(() => assertChapterFile("../secrets.html"));
  assert.throws(() => assertChapterFile("notes.md"));
});

test("keeping a transform inserts it after the passage, strips active content and saves history", async () => {
  const root = await course();
  try {
    assert.deepEqual(await listChapters(root), [{ file: "01-limits.html", title: "Limits" }]);
    const { id } = await keepInBook(root, "01-limits.html", "intro", `<p>Kept explanation.</p><iframe src="https://example.com"></iframe>`, { action: "explain", from: "intro" });
    const html = await readFile(join(root, "textbook", "01-limits.html"), "utf8");
    const kept = html.indexOf(`data-ol-id="${id}"`);
    assert.ok(kept > html.indexOf("After inner.") && kept < html.indexOf("Next passage."));
    assert.ok(html.includes('data-ol-source="kept"'));
    assert.ok(!html.includes("<iframe"));
    assert.equal((await readdir(join(root, ".openlearn", "history", "textbook", "01-limits.html"))).length, 1);
    await keepInBook(root, "01-limits.html", "", "<p>Appended.</p>", { action: "ask", from: "canvas" });
    const appended = await readFile(join(root, "textbook", "01-limits.html"), "utf8");
    assert.ok(appended.indexOf("Appended.") < appended.indexOf("</body>"));
    await assert.rejects(keepInBook(root, "01-limits.html", "nowhere", "<p>x</p>", { action: "explain", from: "x" }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("model replies are reduced to a safe fragment", () => {
  assert.equal(extractFragment("Here you go:\n```html\n<p>Hi</p>\n```"), "<p>Hi</p>");
  assert.equal(extractFragment("<html><body><p>Body</p><embed src=x></body></html>"), "<p>Body</p>");
});

test("apostrophes inside a single-quoted block spec are escaped so the block survives", () => {
  const broken = `<p>Intro</p><ol-steps data-spec='{"title":"Newton's second law","steps":[{"title":"Use F = ma","body":"It's linear: {a} [b]"}]}'></ol-steps><ol-quiz data-spec='{"title":"Fine"}'></ol-quiz>`;
  const fixed = repairSpecAttributes(broken);
  assert.equal(fixed, `<p>Intro</p><ol-steps data-spec='{"title":"Newton&#39;s second law","steps":[{"title":"Use F = ma","body":"It&#39;s linear: {a} [b]"}]}'></ol-steps><ol-quiz data-spec='{"title":"Fine"}'></ol-quiz>`);
  assert.equal(repairSpecAttributes(fixed), fixed);
  assert.equal(repairSpecAttributes(`<ol-graph data-spec='not json'></ol-graph><p>Don't</p>`), `<ol-graph data-spec='not json'></ol-graph><p>Don't</p>`);
  assert.equal(extractFragment(`<ol-steps data-spec='{"title":"Euler's method","steps":[]}'></ol-steps>`), `<ol-steps data-spec='{"title":"Euler&#39;s method","steps":[]}'></ol-steps>`);
});

test("the tutor is asked for blocks as markup, with live controls", () => {
  const prompt = transformPrompt({ file: "01-a.html", olId: "p1", selection: "x", action: "graph" }, { section: "", citations: [], mastery: "", preferences: [] });
  assert.match(prompt, /<ol-step title=/);
  assert.match(prompt, /<ol-slider name="k"/);
  assert.match(prompt, /<ol-plot /);
  assert.doesNotMatch(prompt, /data-spec/);
});

test("student answers on the canvas land on the scene and wake a waiting program", async () => {
  const root = await course();
  try {
    const scene = await readScene(root, "factoring");
    assert.equal(scene.objects.length, 0);
    await writeScene(root, { ...scene, title: "Factoring", objects: [{ id: "q1", type: "input", x: 0, y: 0, prompt: "What is a?", layer: 0, owner: "agent" }] });
    const waiting = waitForStudentEvent(root, "factoring", { kind: "answer", target: "q1", timeoutMs: 5_000 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await recordStudentEvent(root, "factoring", { kind: "answer", target: "q1", value: "3" });
    const event = await waiting;
    assert.equal(event?.value, "3");
    const after = await readScene(root, "factoring");
    assert.equal(after.objects.find((object) => object.id === "q1")?.data?.answer, "3");
    await recordStudentEvent(root, "factoring", { kind: "selection", value: "a limit describes nearby values", target: "01-limits.html#intro" });
    assert.ok((await readScene(root, "factoring")).objects.some((object) => object.type === "excerpt" && object.owner === "student"));
    assert.equal(await waitForStudentEvent(root, "factoring", { kind: "strokes", timeoutMs: 400 }), null);
    await assert.rejects(recordStudentEvent(root, "../escape", { kind: "answer", value: "1" }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("voice turns carry the spoken rules once and replies are cleaned for speech", () => {
  const first = voicePrompt(voiceTurnSchema.parse({ text: "quiz me on limits", moving: true }), true);
  assert.ok(first.includes("handoff_save") && first.includes("on the move") && first.endsWith('"""quiz me on limits"""'));
  assert.equal(voicePrompt(voiceTurnSchema.parse({ text: "three", threadId: "t1" }), false), 'The student said: """three"""');
  assert.equal(spokenText("## Hint\n- Try **factoring** `x^2 - 9`, see [lecture 3](notes/l3.md#page=2). $a$"), "Hint Try factoring x^2 - 9, see lecture 3. a");
  assert.throws(() => voiceTurnSchema.parse({ text: "   " }));
});
