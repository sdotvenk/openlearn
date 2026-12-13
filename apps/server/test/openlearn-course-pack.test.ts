import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildZip, listZipEntries } from "@openwork/workbook";
import { setUpCourseWorkspace } from "../src/openlearn/course.js";
import { exportCoursePack, importCoursePack } from "../src/openlearn/course-pack.js";
import { addCards, readDeck, reviewCard } from "../src/openlearn/flashcards.js";
import { recordActivity } from "../src/openlearn/preferences.js";
import { saveMedia } from "../src/openlearn/media-store.js";

const encode = (text: string) => new TextEncoder().encode(text);

async function sourceCourse(root: string): Promise<void> {
  await setUpCourseWorkspace(root, { title: "Calculus", code: "MATH 1A" });
  await mkdir(join(root, "textbook"), { recursive: true });
  await writeFile(join(root, "textbook", "01-limits.html"), "<html><title>Limits</title><body>limits</body></html>");
  await writeFile(join(root, "materials", "lectures", "L01.md"), "# Lecture 1");
  await writeFile(join(root, ".openlearn", "instructor-profile.md"), "Prof uses epsilon-delta.");
  const added = await addCards(root, "Limits", [{ front: "Define a limit", back: "…" }]);
  const deck = await readDeck(root, added.deck);
  await reviewCard(root, added.deck, deck?.cards[0]?.id ?? "", "easy");
  await saveMedia(root, { title: "Limits explainer", kind: "explainer", scenes: [{ id: "a", lines: [{ text: "Hello" }] }] });
  await recordActivity(root, { kind: "quiz", summary: "private", outcome: { right: 1, total: 2 } });
}

test("a pack carries the book, skills, profile, decks and lessons but never personal progress", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-pack-"));
  try {
    const source = join(root, "source");
    await sourceCourse(source);
    const pack = await exportCoursePack(source);
    assert.equal(pack.fileName, "math-1a.openlearn.zip");
    const names = listZipEntries(pack.bytes, { maxEntries: 5_000, maxCompressedBytes: 1e9, maxEntryUncompressedBytes: 1e9, maxTotalUncompressedBytes: 1e9 }).map((entry) => entry.name);
    assert.ok(names.includes("pack.json") && names.includes("course.json") && names.includes("textbook/01-limits.html"));
    assert.ok(names.includes(".openlearn/instructor-profile.md") && names.includes(".openlearn/flashcards/limits.json") && names.includes(".openlearn/media/limits-explainer.json"));
    assert.ok(names.some((name) => name.startsWith(".opencode/skills/tutor/")));
    assert.ok(!names.some((name) => name.includes("learner.json") || name.includes("activity") || name.startsWith("materials/")));
    assert.ok((await exportCoursePack(source, { materials: true })).bytes.byteLength > pack.bytes.byteLength);

    const target = join(root, "target");
    await setUpCourseWorkspace(target, { title: "My calculus" });
    await writeFile(join(target, ".opencode", "skills", "tutor", "SKILL.md"), "my own tutor");
    await mkdir(join(target, "textbook"), { recursive: true });
    await writeFile(join(target, "textbook", "01-limits.html"), "<html>my own chapter</html>");
    const report = await importCoursePack(target, pack.bytes);
    assert.equal(report.title, "Calculus");
    assert.equal(report.cards, 1);
    assert.ok(report.keptYours.includes(".opencode/skills/tutor/SKILL.md"));
    assert.deepEqual(report.sideBySide, ["textbook/01-limits.imported.html"]);
    assert.equal(await readFile(join(target, ".opencode", "skills", "tutor", "SKILL.md"), "utf8"), "my own tutor");
    assert.equal(JSON.parse(await readFile(join(target, "course.json"), "utf8")).title, "My calculus");
    const deck = await readDeck(target, "limits");
    assert.equal(deck?.cards[0]?.schedule.reps, 0);
    assert.ok(!(await readdir(join(target, ".openlearn"))).includes("activity.jsonl"));
    assert.equal((await importCoursePack(target, pack.bytes)).cards, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("unsafe entries are ignored and non-packs are refused", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-pack-bad-"));
  try {
    await setUpCourseWorkspace(root, { title: "Target" });
    const hostile = await buildZip([
      { name: "pack.json", data: encode(JSON.stringify({ format: "openlearn-pack", version: 1, title: "Evil", createdAt: "2026-12-13T00:00:00Z", includes: { materials: false, notes: false } })) },
      { name: "textbook/../../escape.html", data: encode("x") },
      { name: ".openlearn/learner.json", data: encode("{}") },
      { name: "/etc/passwd", data: encode("x") },
      { name: "textbook/ok.html", data: encode("<html>ok</html>") },
    ]);
    const report = await importCoursePack(root, hostile);
    assert.deepEqual(report.rejected.sort(), ["/etc/passwd", ".openlearn/learner.json", "textbook/../../escape.html"].sort());
    assert.equal(report.added, 1);
    await assert.rejects(readFile(join(root, "..", "escape.html"), "utf8"));
    await assert.rejects(importCoursePack(root, await buildZip([{ name: "x.txt", data: encode("x") }])), /not an OpenLearn course pack/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
