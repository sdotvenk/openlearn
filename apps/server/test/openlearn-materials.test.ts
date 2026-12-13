import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildZip, utf8Bytes } from "@openwork/workbook";
import { buildTestPdf } from "../src/pdf-attachments/pdf-fixture.test-helper.js";
import { courseManifestSchema, readCourseManifest, setUpCourseWorkspace } from "../src/openlearn/course.js";
import { COURSE_SKILLS } from "../src/openlearn/course-skills.js";
import { indexMaterials, loadIndex, readUnit, searchIndex, splitLongText } from "../src/openlearn/materials.js";
import { OpenLearnMaterials, courseInstructions } from "../src/opencode-plugins/openlearn-materials.js";
import { ensureWorkspaceFiles } from "../src/workspace-init.js";

async function workspace(): Promise<string> {
  return mkdtemp(join(tmpdir(), "openlearn-"));
}

function deck(slides: { title: string; bullets: string[] }[]): Promise<Uint8Array> {
  const ns = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"`;
  const shape = (type: string, lines: string[]) => `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody>${lines.map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`;
  const parts = [
    { name: "ppt/presentation.xml", data: utf8Bytes(`<p:presentation ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst></p:presentation>`) },
    { name: "ppt/_rels/presentation.xml.rels", data: utf8Bytes(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slides.map((_, i) => `<Relationship Id="rId${i + 2}" Target="slides/slide${i + 1}.xml"/>`).join("")}</Relationships>`) },
    ...slides.map((slide, i) => ({ name: `ppt/slides/slide${i + 1}.xml`, data: utf8Bytes(`<p:sld ${ns}><p:cSld><p:spTree>${shape("title", [slide.title])}${shape("body", slide.bullets)}</p:spTree></p:cSld></p:sld>`) })),
  ];
  return buildZip(parts);
}

test("course setup creates folders, a manifest and skills without overwriting student files", async () => {
  const root = await workspace();
  try {
    await mkdir(join(root, ".opencode", "skills", "professor"), { recursive: true });
    await writeFile(join(root, ".opencode", "skills", "professor", "SKILL.md"), "my own professor");
    const first = await setUpCourseWorkspace(root, { title: "Data Structures", code: "CS 61B", instructor: "Prof. Example" });
    assert.equal(first.manifest.learningMode, "tutor");
    assert.ok(first.created.includes("course.json"));
    assert.ok(first.created.includes("materials/lectures/"));
    assert.equal(await readFile(join(root, ".opencode", "skills", "professor", "SKILL.md"), "utf8"), "my own professor");
    for (const skill of COURSE_SKILLS) {
      if (skill.name !== "professor") assert.match(await readFile(join(root, ".opencode", "skills", skill.name, "SKILL.md"), "utf8"), new RegExp(`name: "${skill.name}"`));
    }
    assert.match(await readFile(join(root, ".opencode", "skills", "socratic-tutor", "LICENSE.md"), "utf8"), /Jane Street/);
    const second = await setUpCourseWorkspace(root, { title: "Something else" });
    assert.deepEqual(second.created, []);
    assert.equal((await readCourseManifest(root))?.title, "Data Structures");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the course preset scaffolds a course and other presets do not", async () => {
  const course = await workspace();
  const starter = await workspace();
  try {
    const result = await ensureWorkspaceFiles(course, "course");
    assert.ok(result.reloadReasons.includes("skills"));
    assert.ok(courseManifestSchema.safeParse(JSON.parse(await readFile(join(course, "course.json"), "utf8"))).success);
    await ensureWorkspaceFiles(starter, "starter");
    assert.equal(await readCourseManifest(starter), null);
  } finally {
    await rm(course, { recursive: true, force: true });
    await rm(starter, { recursive: true, force: true });
  }
});

test("materials from PDF, slides and Markdown are indexed, searched and cited by page, slide and section", async () => {
  const root = await workspace();
  try {
    await setUpCourseWorkspace(root, { title: "Algorithms" });
    await writeFile(join(root, "materials", "lectures", "L01.pdf"), buildTestPdf(["Welcome to the course", "Binary search halves the interval each step"]));
    await writeFile(join(root, "materials", "lectures", "L02.pptx"), await deck([
      { title: "Hash tables", bullets: ["Chaining resolves collisions", "Load factor alpha"] },
      { title: "Dynamic arrays", bullets: ["Amortized analysis of resizing", "Doubling gives constant amortized append"] },
    ]));
    await writeFile(join(root, "materials", "readings", "notes.md"), "# Graphs\nBreadth-first search visits by layers.\n\n## Shortest paths\nDijkstra needs nonnegative weights.\n");
    await writeFile(join(root, "materials", "readings", "song.mp3"), "not material");

    const first = await indexMaterials(root);
    assert.deepEqual(first.summary.indexed.sort(), ["materials/lectures/L01.pdf", "materials/lectures/L02.pptx", "materials/readings/notes.md"]);
    assert.deepEqual(first.summary.failed, []);
    assert.ok(first.summary.skipped.some((entry) => entry.path === "materials/readings/song.mp3"));

    const index = await loadIndex(root);
    assert.equal(searchIndex(index, "amortized resizing").at(0)?.citation, "materials/lectures/L02.pptx#slide=2");
    assert.equal(searchIndex(index, "binary search interval").at(0)?.citation, "materials/lectures/L01.pdf#page=2");
    assert.equal(searchIndex(index, "Dijkstra weights").at(0)?.citation, "materials/readings/notes.md#section=2");
    assert.deepEqual(searchIndex(index, "the of and"), []);
    assert.equal(searchIndex(index, "hash", { pathPrefix: "materials/readings/" }).length, 0);

    const unit = readUnit(index, "materials/lectures/L02.pptx", "slide=1");
    assert.equal(unit.units.length, 1);
    assert.match(unit.units.at(0)?.text ?? "", /Chaining resolves collisions/);
    assert.throws(() => readUnit(index, "materials/lectures/L02.pptx", "slide=9"));

    const second = await indexMaterials(root);
    assert.deepEqual(second.summary.indexed, []);
    assert.equal(second.summary.unchanged, 3);

    await rm(join(root, "materials", "readings", "notes.md"));
    const third = await indexMaterials(root);
    assert.deepEqual(third.summary.removed, ["materials/readings/notes.md"]);
    assert.equal(searchIndex(await loadIndex(root), "Dijkstra").length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a broken file is reported without stopping the rest of the index", async () => {
  const root = await workspace();
  try {
    await mkdir(join(root, "materials"), { recursive: true });
    await writeFile(join(root, "materials", "broken.pdf"), "not a pdf");
    await writeFile(join(root, "materials", "ok.txt"), "Recursion needs a base case.");
    const { summary } = await indexMaterials(root);
    assert.deepEqual(summary.failed.map((entry) => entry.path), ["materials/broken.pdf"]);
    assert.equal(searchIndex(await loadIndex(root), "recursion base case").at(0)?.citation, "materials/ok.txt#part=1");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("long text is split near the target size without losing words", () => {
  const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} ${"word ".repeat(30)}`).join("\n\n");
  const parts = splitLongText(text, 500);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((part) => part.length <= 500));
  assert.equal(parts.join(" ").trim().split(/\s+/).length, text.trim().split(/\s+/).length);
});

test("the plugin adds course instructions only in a course and its tools reject paths outside the workspace", async () => {
  const root = await workspace();
  try {
    const plain = await OpenLearnMaterials({ directory: root });
    const empty = { system: [] };
    await plain["experimental.chat.system.transform"]({}, empty);
    assert.deepEqual(empty.system, []);

    const setup = JSON.parse(await plain.tool.course_setup.execute({ title: "Physics" }, { directory: root }));
    assert.equal(setup.course.title, "Physics");
    const output = { system: [] };
    await (await OpenLearnMaterials({ directory: root }))["experimental.chat.system.transform"]({}, output);
    assert.match(output.system.join("\n"), /OpenLearn course: Physics/);
    assert.match(output.system.join("\n"), /never write the answers/);

    await assert.rejects(plain.tool.materials_index.execute({ folder: "../elsewhere" }, { directory: root }), /outside the course workspace/);
    const search = JSON.parse(await plain.tool.materials_search.execute({ query: "momentum" }, { directory: root }));
    assert.equal(search.ok, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("assistant mode instructions allow graded work", () => {
  const manifest = courseManifestSchema.parse({ version: 1, title: "Essay Writing", learningMode: "assistant" });
  assert.match(courseInstructions(manifest), /you may do graded work/);
});

test("photos wait for a transcript, are cited by their own path, and need a new transcript when the photo changes", async () => {
  const root = await workspace();
  try {
    await setUpCourseWorkspace(root, { title: "Calculus" });
    const photo = join(root, "materials", "lectures", "board.jpg");
    await writeFile(photo, "jpeg bytes one");
    const plugin = await OpenLearnMaterials({ directory: root });

    const first = JSON.parse(await plugin.tool.materials_index.execute({}, { directory: root }));
    assert.deepEqual(first.needsTranscription, [{ path: "materials/lectures/board.jpg", open: "materials/lectures/board.jpg" }]);
    assert.deepEqual(first.folders.map((result: { folder: string }) => result.folder), ["materials", "notes", "textbook"]);
    assert.match(first.next, /materials_transcribe/);

    const saved = JSON.parse(await plugin.tool.materials_transcribe.execute({ path: "materials/lectures/board.jpg", text: "## Chain rule\nThe derivative of f(g(x)) is f'(g(x)) g'(x)." }, { directory: root }));
    assert.equal(saved.transcript, ".openlearn/transcripts/materials/lectures/board.jpg.md");
    const second = await indexMaterials(root);
    assert.deepEqual(second.summary.indexed, ["materials/lectures/board.jpg"]);
    assert.equal(searchIndex(await loadIndex(root), "chain rule derivative").at(0)?.citation, "materials/lectures/board.jpg#section=1");
    assert.equal((await indexMaterials(root)).summary.unchanged, 1);
    await writeFile(join(root, "notes", "07-calculus.md"), "# Lecture 7\n## Chain rule\nWorked chain rule example from the board.\n");
    await plugin.tool.materials_index.execute({}, { directory: root });
    const hits = searchIndex(await loadIndex(root), "chain rule");
    assert.deepEqual(new Set(hits.map((hit) => hit.source)), new Set(["course material", "study notes"]));
    await rm(join(root, "notes", "07-calculus.md"));
    await indexMaterials(root, "notes");

    await writeFile(photo, "jpeg bytes two");
    const third = await indexMaterials(root);
    assert.deepEqual(third.summary.needsTranscription.map((entry) => entry.path), ["materials/lectures/board.jpg"]);
    assert.equal(searchIndex(await loadIndex(root), "chain rule").length, 0);

    await assert.rejects(plugin.tool.materials_transcribe.execute({ path: "materials/lectures/board.mp3", text: "x" }, { directory: root }), /not a photo/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("HEIC photos are converted once to a JPEG the model can open, and a failed conversion says how to fix it", async () => {
  const root = await workspace();
  try {
    await mkdir(join(root, "materials"), { recursive: true });
    await writeFile(join(root, "materials", "IMG_1.HEIC"), "heic bytes");
    let calls = 0;
    const fakeConvert = async (_source: string, destination: string) => {
      calls++;
      await writeFile(destination, "jpeg");
    };
    const first = await indexMaterials(root, "materials", fakeConvert);
    const open = first.summary.needsTranscription.at(0)?.open ?? "";
    assert.match(open, /^\.openlearn\/converted\/materials\/IMG_1\.HEIC\.[0-9a-f]{12}\.jpg$/);
    assert.equal(await readFile(join(root, ...open.split("/")), "utf8"), "jpeg");
    await indexMaterials(root, "materials", fakeConvert);
    assert.equal(calls, 1);

    await writeFile(join(root, "materials", "IMG_2.heic"), "other bytes");
    const failing = await indexMaterials(root, "materials", async () => { throw new Error("no converter"); });
    assert.match(failing.summary.failed.find((entry) => entry.path === "materials/IMG_2.heic")?.error ?? "", /Most Compatible/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
