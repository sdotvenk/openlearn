import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { HeadlessThreadMessage, HeadlessThreadSnapshot } from "@openwork/headless-threads";
import { readAppKit, saveApp, writeAppKit } from "../src/openlearn/app-store.js";
import { finishedPart, ndjsonResponse, replySoFar } from "../src/openlearn/stream.js";

const message = (id: string, role: string, text: string, parentId: string | null = null): HeadlessThreadMessage => ({
  id, role, parentId, createdAt: 0, error: null, usage: null,
  parts: text ? [{ id: `${id}-p`, type: "text", text }] : [],
} as HeadlessThreadMessage);

const snapshot = (messages: HeadlessThreadMessage[]): HeadlessThreadSnapshot => ({ threadId: "t", title: null, directory: null, status: "running", messages, todos: [] } as HeadlessThreadSnapshot);

test("a streamed reply shows only this turn's latest text", () => {
  const earlier = [message("u1", "user", "hi"), message("a1", "assistant", "Old answer")];
  assert.equal(replySoFar(snapshot(earlier), { messageCountBefore: 2, messageId: null }), "");
  const now = snapshot([...earlier, message("u2", "user", "next"), message("a2", "assistant", "Let me", "u2"), message("a3", "assistant", "", "u2")]);
  assert.equal(replySoFar(now, { messageCountBefore: 2, messageId: "u2" }), "Let me");
  assert.equal(replySoFar(now, { messageCountBefore: 2, messageId: "missing" }), "Let me");
});

test("a half-written fragment shows only what is finished", () => {
  assert.equal(finishedPart("```html\n<p>One</p>\n<ol-steps title=\"S\"><ol-step title=\"A\">x</ol-step>"), "<p>One</p>");
  assert.equal(finishedPart("<p>One</p><ol-quiz title=\"Q\"><ol-question>Why?</ol-question></ol-quiz><p>Tw"), "<p>One</p><ol-quiz title=\"Q\"><ol-question>Why?</ol-question></ol-quiz><p>Tw");
  assert.equal(finishedPart("<p>One</p><svg viewBox=\"0 0 1 1\"><circle r=\"1\"/>"), "<p>One</p>");
  assert.equal(finishedPart("<p>One</p><ol-gra"), "<p>One</p>");
  assert.equal(finishedPart("<p>Ok</p>\n```\nThanks"), "<p>Ok</p>");
  assert.equal(finishedPart(`<ol-steps data-spec='{"title":"Newton's law"}'></ol-steps>`), `<ol-steps data-spec='{"title":"Newton&#39;s law"}'></ol-steps>`);
});

test("a streamed answer sends each new partial once, then the result", async () => {
  const response = ndjsonResponse(async (emit) => {
    emit("a");
    emit("a");
    emit("ab");
    return { reply: "abc" };
  });
  assert.equal(response.headers.get("content-type"), "application/x-ndjson");
  const lines = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines, [{ type: "partial", text: "a" }, { type: "partial", text: "ab" }, { type: "done", result: { reply: "abc" } }]);
  const failed = await ndjsonResponse(async () => { throw new Error("The tutor did not finish (timeout)."); }).text();
  assert.deepEqual(JSON.parse(failed), { type: "error", message: "The tutor did not finish (timeout)." });
});

test("a streamed answer sends each new tutor step once, between partials", async () => {
  const response = ndjsonResponse(async (emit, step) => {
    step("");
    step("Read chapter-2.html");
    step("Read chapter-2.html");
    emit("a");
    step("Edited chapter-2.html");
    return { reply: "a" };
  });
  const lines = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines, [{ type: "step", text: "Read chapter-2.html" }, { type: "partial", text: "a" }, { type: "step", text: "Edited chapter-2.html" }, { type: "done", result: { reply: "a" } }]);
});

test("building-block values are saved with the app and refused for unknown apps", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-kit-"));
  await saveApp(root, { id: "spring", title: "Spring", glyph: "S", html: "<ol-slider name=\"k\"></ol-slider>" });
  assert.deepEqual(await readAppKit(root, "spring"), {});
  await writeAppKit(root, "spring", { k: 15, view: "Energy", damped: true });
  assert.deepEqual(await readAppKit(root, "spring"), { k: 15, view: "Energy", damped: true });
  await assert.rejects(writeAppKit(root, "nothing", { k: 1 }), /does not exist/);
});

test("the tutor's steps read as what it is doing now, in the student's words", async () => {
  const { tutorStep } = await import("../src/openlearn/chat.js");
  assert.equal(tutorStep(null), "");
  assert.equal(tutorStep("Read chapter-2.html"), "Reading chapter-2.html");
  assert.equal(tutorStep("Used openlearn_app_save"), "Building an app");
  assert.equal(tutorStep("Used app_save"), "Building an app");
  assert.equal(tutorStep("Used openlearn_voice_act"), "");
  assert.equal(tutorStep("Searched for \"torque\""), "Searching for \"torque\"");
});
