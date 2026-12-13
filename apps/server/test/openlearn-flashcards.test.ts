import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addCards, dueCards, listDecks, readDeck, reviewCard, schedule, type Card } from "../src/openlearn/flashcards.js";
import { OpenLearnMaterials } from "../src/opencode-plugins/openlearn-materials.js";
import { COURSE_SKILLS } from "../src/openlearn/course-skills.js";
import { installCourseSkills } from "../src/openlearn/course.js";

const NOW = new Date("2026-12-13T12:00:00Z");
const DAY = 24 * 60 * 60_000;

function card(): Card {
  return { id: "c1", front: "f", back: "b", createdAt: NOW.toISOString(), schedule: { due: NOW.toISOString(), intervalDays: 0, ease: 2.5, reps: 0, lapses: 0 } };
}

test("grades space reviews out, and a lapse brings the card back within minutes", () => {
  const first = schedule(card(), "good", NOW);
  assert.equal(first.schedule.intervalDays, 1);
  const second = schedule(first, "good", NOW);
  assert.equal(second.schedule.intervalDays, 3);
  const third = schedule(second, "good", NOW);
  assert.equal(third.schedule.intervalDays, 8);
  assert.ok(schedule(second, "easy", NOW).schedule.intervalDays > third.schedule.intervalDays);
  assert.ok(schedule(second, "hard", NOW).schedule.intervalDays < third.schedule.intervalDays);
  const lapse = schedule(third, "again", NOW);
  assert.equal(lapse.schedule.reps, 0);
  assert.equal(lapse.schedule.lapses, 1);
  assert.equal(Date.parse(lapse.schedule.due) - NOW.getTime(), 10 * 60_000);
  assert.ok(lapse.schedule.ease < third.schedule.ease);
});

test("decks skip duplicate fronts, list what is due and save reviews", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-cards-"));
  try {
    const added = await addCards(root, "Lecture 3: Limits", [{ front: "Define a limit", back: "…" }, { front: "define a limit", back: "dup" }, { front: "\\(\\lim_{x\\to 0} \\sin x / x\\)", back: "1", cite: "materials/L03.pdf#page=4" }], NOW);
    assert.deepEqual(added, { deck: "lecture-3-limits", added: 2, skipped: 1 });
    assert.deepEqual(await listDecks(root, NOW), [{ id: "lecture-3-limits", title: "Lecture 3: Limits", cards: 2, due: 2 }]);
    const deck = await readDeck(root, "lecture-3-limits");
    const target = deck?.cards[0];
    assert.ok(target);
    await reviewCard(root, "lecture-3-limits", target.id, "good", NOW);
    const after = await readDeck(root, "lecture-3-limits");
    assert.ok(after);
    assert.equal(dueCards(after, NOW).length, 1);
    assert.equal(dueCards(after, new Date(NOW.getTime() + 2 * DAY)).length, 2);
    await assert.rejects(reviewCard(root, "lecture-3-limits", "missing", "good", NOW));
    await assert.rejects(readDeck(root, "../escape"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the plugin offers flashcards_add and the study skills ship with every course", async () => {
  const plugin = await OpenLearnMaterials({ directory: tmpdir() });
  assert.ok(plugin.tool && "flashcards_add" in plugin.tool);
  for (const name of ["flashcards", "formula-sheet", "problem-toolkit"]) assert.ok(COURSE_SKILLS.some((skill) => skill.name === name), name);
});

test("new course skills reach existing courses once, and a skill the student deleted stays deleted", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-skills-"));
  try {
    await writeFile(join(root, "course.json"), JSON.stringify({ version: 1, title: "Old course" }));
    const first = await installCourseSkills(root);
    assert.ok(first.includes(join(".opencode", "skills", "flashcards", "SKILL.md")));
    await rm(join(root, ".opencode", "skills", "flashcards"), { recursive: true });
    assert.deepEqual(await installCourseSkills(root), []);
    await assert.rejects(readFile(join(root, ".opencode", "skills", "flashcards", "SKILL.md"), "utf8"));
    await writeFile(join(root, ".openlearn", "skills-installed.json"), "not json");
    assert.ok((await installCourseSkills(root)).length > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
