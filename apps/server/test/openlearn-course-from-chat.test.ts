import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { HeadlessThreadTranscript } from "@openwork/headless-threads";
import { materialsMentioned, seedCourse } from "../src/openlearn/course-from-chat.js";
import { readCourseManifest } from "../src/openlearn/course.js";

function transcript(): HeadlessThreadTranscript {
  const message = (role: string, text: string, parts: HeadlessThreadTranscript["messages"][number]["parts"] = []) => ({ id: `${role}${text.length}`, role, createdAt: null, completedAt: null, text, reasoning: "", toolCalls: [], parts });
  const value: HeadlessThreadTranscript = {
    threadId: "t1", title: "Vision transformers", status: { type: "idle" }, finalAssistantText: "", terminalError: null,
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0 },
    messages: [
      message("user", "Help me understand vit-paper.pdf"),
      message("assistant", "Patches become tokens.", [{ type: "tool", partId: "p", name: "read", callId: null, status: "completed", title: null, input: { filePath: "papers/attention.md" }, output: null, error: null, startedAt: null, endedAt: null }]),
    ],
  };
  return value;
}

test("files the chat used become course materials and the chat becomes a note", async () => {
  const base = await mkdtemp(join(tmpdir(), "openlearn-chat-"));
  const source = join(base, "work");
  await mkdir(join(source, "papers"), { recursive: true });
  await writeFile(join(source, "vit-paper.pdf"), "%PDF-1.4");
  await writeFile(join(source, "papers", "attention.md"), "# Attention\n\nQueries and keys.\n");
  await writeFile(join(source, "unrelated.md"), "# Nope\n");
  const folder = join(base, "Vision transformers");
  const result = await seedCourse(source, transcript(), { sessionId: "t1", title: "Vision transformers", folder });
  assert.deepEqual(result.copied.sort(), ["materials/readings/attention.md", "materials/readings/vit-paper.pdf"]);
  assert.equal((await readCourseManifest(folder))?.title, "Vision transformers");
  assert.equal((await readCourseManifest(folder))?.origin, "self");
  const notes = await readdir(join(folder, "materials", "my-notes"));
  assert.ok(notes.includes("Vision transformers (chat).md"));
  assert.match(await readFile(join(folder, "materials", "my-notes", "Vision transformers (chat).md"), "utf8"), /## Me\n\nHelp me understand vit-paper\.pdf/);
  await assert.rejects(seedCourse(source, transcript(), { sessionId: "t1", title: "Again", folder }), /already has files/);
  await assert.rejects(seedCourse(source, transcript(), { sessionId: "t1", title: "Inside", folder: join(source, "course") }), /outside this workspace/);
});

test("only files named in the chat are picked", () => {
  assert.deepEqual(materialsMentioned("see Notes/Week 1.md and slides.pdf", ["Notes/Week 1.md", "slides.pdf", "other.pdf"]), ["Notes/Week 1.md", "slides.pdf"]);
});
