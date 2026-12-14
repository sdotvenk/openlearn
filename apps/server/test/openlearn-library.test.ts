import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bookOutline, listMaterials, materialFile, materialUnit, searchCourse } from "../src/openlearn/library.js";
import { indexMaterials } from "../src/openlearn/materials.js";

const CHAPTER = `<!doctype html><html><head><title>The Fourier transform</title></head><body>
<h1>The Fourier transform</h1>
<h2 data-ol-id="s1">Definition</h2>
<p data-ol-id="p1">The transform turns a signal into a spectrum.</p>
<div data-ol-id="e1">\\[X(\\omega) = \\int x(t) e^{-j\\omega t}\\,dt\\]</div>
<h3 data-ol-id="s2">Inverse</h3>
<h2 data-ol-id="s3">Parseval&#39;s theorem</h2>
<p data-ol-id="p2">Energy is the same in time and in frequency.</p>
<div data-ol-id="e2">$$\\int |x(t)|^2 dt = \\frac{1}{2\\pi}\\int |X(\\omega)|^2 d\\omega$$</div>
</body></html>`;

async function course(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "openlearn-library-"));
  await mkdir(join(root, "textbook"), { recursive: true });
  await mkdir(join(root, "materials", "lectures"), { recursive: true });
  await writeFile(join(root, "textbook", "01-intro.html"), "<html><head><title>Signals</title></head><body><h2 data-ol-id=\"a\">Notation</h2></body></html>");
  await writeFile(join(root, "textbook", "02-fourier.html"), CHAPTER);
  await writeFile(join(root, "materials", "lectures", "Lecture 12.md"), "# Parseval\n\nEnergy is preserved by the transform.\n\n# Sampling\n\nThe Nyquist rate.\n");
  await indexMaterials(root, "materials");
  return root;
}

test("the outline numbers sections by chapter and finds display equations", async () => {
  const root = await course();
  const [first, second] = await bookOutline(root);
  assert.equal(first?.sections[0]?.number, "1.1");
  assert.deepEqual(second?.sections.map((section) => [section.number, section.title]), [["2.1", "Definition"], ["2.1.1", "Inverse"], ["2.2", "Parseval's theorem"]]);
  assert.deepEqual(second?.equations.map((equation) => [equation.number, equation.olId, equation.section]), [["(2.1)", "e1", "Definition"], ["(2.2)", "e2", "Parseval's theorem"]]);
});

test("search finds sections, equations by their context, and lecture files", async () => {
  const root = await course();
  const result = await searchCourse(root, "parseval");
  assert.equal(result.book[0]?.kind, "section");
  assert.equal(result.book[0]?.olId, "s3");
  const equation = result.book.find((hit) => hit.kind === "equation");
  assert.equal(equation?.olId, "e2");
  assert.match(equation?.tex ?? "", /\\frac/);
  assert.equal(result.materials[0]?.path, "materials/lectures/Lecture 12.md");
  assert.deepEqual(await searchCourse(root, "  "), { book: [], materials: [] });
});

test("course files list with their units and stay inside materials", async () => {
  const root = await course();
  const files = await listMaterials(root);
  assert.equal(files.length, 1);
  assert.equal(files[0]?.folder, "lectures");
  assert.equal(files[0]?.units.length, 2);
  assert.match((await materialUnit(root, "materials/lectures/Lecture 12.md", "section=2")).text, /Nyquist/);
  assert.equal((await materialFile(root, "materials/lectures/Lecture 12.md")).name, "Lecture 12.md");
  await assert.rejects(materialFile(root, "textbook/02-fourier.html"), /not a course file/);
  await assert.rejects(materialFile(root, "materials/../course.json"), /not a course file/);
});
