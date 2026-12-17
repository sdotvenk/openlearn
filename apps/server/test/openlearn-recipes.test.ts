import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deleteApp, ensureStarterApps, readApp, resetStarterApp, saveApp } from "../src/openlearn/app-store.js";
import { installCourseSkills } from "../src/openlearn/course.js";
import { RECIPES, RECIPES_FOLDER } from "../src/openlearn/recipes.js";

test("the textbook and flashcards are installed once as course apps from their recipes", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-recipes-"));
  assert.deepEqual((await ensureStarterApps(root)).sort(), ["flashcards", "textbook"]);
  const textbook = await readApp(root, "textbook");
  assert.equal(textbook?.status, "kept");
  assert.equal(textbook?.recipe, "textbook");
  assert.deepEqual(textbook?.origin, { kind: "course" });
  assert.match(textbook?.html ?? "", /chapterDocument/);
  await deleteApp(root, "flashcards");
  assert.deepEqual(await ensureStarterApps(root), []);
  assert.equal(await readApp(root, "flashcards"), null);
});

test("a changed starter app can be reset to its recipe", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-recipes-"));
  await ensureStarterApps(root);
  const before = await readApp(root, "textbook");
  await saveApp(root, { id: "textbook", title: "Textbook", glyph: "T", html: "<p>mine</p>", status: "kept", origin: { kind: "course" }, recipe: "textbook" });
  assert.equal((await readApp(root, "textbook"))?.html, "<p>mine</p>");
  const reset = await resetStarterApp(root, "textbook");
  assert.equal(reset.html, before?.html);
  await saveApp(root, { id: "made", title: "Made", glyph: "M", html: "<p>x</p>" });
  await assert.rejects(resetStarterApp(root, "made"), /not built from a recipe/);
});

test("recipes install as a skill the agent and the student can read and extend", async () => {
  const root = await mkdtemp(join(tmpdir(), "openlearn-recipes-"));
  await installCourseSkills(root);
  const skill = await readFile(join(root, RECIPES_FOLDER, "SKILL.md"), "utf8");
  assert.match(skill, /openlearn\.course\("chapters"\)/);
  for (const recipe of RECIPES) assert.ok((await readFile(join(root, RECIPES_FOLDER, recipe.id, "RECIPE.md"), "utf8")).length > 100);
  assert.equal(await readFile(join(root, RECIPES_FOLDER, "flashcards", "app.html"), "utf8"), RECIPES.find((recipe) => recipe.id === "flashcards")?.html);
});
