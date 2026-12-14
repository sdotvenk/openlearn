import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildZip, listZipEntries, readZipEntryData, utf8Bytes } from "@openwork/workbook";
import { readStudioAsset } from "../src/openlearn/assets.js";
import { readCourseManifest, setUpCourseWorkspace } from "../src/openlearn/course.js";
import { COURSE_SKILLS } from "../src/openlearn/course-skills.js";
import { exportCoursePack, importCoursePack } from "../src/openlearn/course-pack.js";
import { mapView, readLearningMap, saveLearningMap, setConceptStatus } from "../src/openlearn/learning-map.js";
import { epubUnits, htmlUnits, indexMaterials, loadIndex, outlineOf, readUnit, searchIndex } from "../src/openlearn/materials.js";
import { OpenLearnMaterials, courseInstructions } from "../src/opencode-plugins/openlearn-materials.js";

async function workspace(): Promise<string> {
  return mkdtemp(join(tmpdir(), "openlearn-self-"));
}

function chapter(title: string, body: string): Uint8Array {
  return utf8Bytes(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`);
}

function epub(options: { encryption?: string } = {}): Promise<Uint8Array> {
  return buildZip([
    { name: "mimetype", data: utf8Bytes("application/epub+zip") },
    { name: "META-INF/container.xml", data: utf8Bytes(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`) },
    ...(options.encryption ? [{ name: "META-INF/encryption.xml", data: utf8Bytes(options.encryption) }] : []),
    { name: "OEBPS/content.opf", data: utf8Bytes(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><manifest>
      <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
      <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
      <item id="cover" href="images/cover.png" media-type="image/png"/>
    </manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`) },
    { name: "OEBPS/nav.xhtml", data: utf8Bytes(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">1. Feedback &amp; stability</a></li><li><a href="text/ch2.xhtml#top">2. Frequency response</a></li></ol></nav></body></html>`) },
    { name: "OEBPS/text/ch1.xhtml", data: chapter("ch1", "<h1>Feedback</h1><p>A closed loop compares output with a reference.</p><h2>Stability</h2><p>Poles in the left half plane mean the system is stable.</p>") },
    { name: "OEBPS/text/ch2.xhtml", data: chapter("ch2", "<h1 id=\"top\">Frequency response</h1><p>Bode plots show gain and phase against frequency.</p>") },
  ]);
}

test("EPUB books are read chapter by chapter with section citations and titles from the table of contents", async () => {
  const units = await epubUnits(await epub());
  assert.deepEqual(units.map((unit) => unit.locator), ["chapter=1&section=1", "chapter=1&section=2", "chapter=2&section=1"]);
  assert.equal(units[0]?.label, "1. Feedback & stability › Feedback");
  assert.equal(units[1]?.label, "1. Feedback & stability › Stability");
  assert.equal(units[2]?.label, "2. Frequency response › Frequency response");
  assert.match(units[1]?.text ?? "", /left half plane/);

  const root = await workspace();
  try {
    await setUpCourseWorkspace(root, { title: "Controls", origin: "self" });
    await writeFile(join(root, "materials", "books", "controls.epub"), await epub());
    const { summary } = await indexMaterials(root);
    assert.deepEqual(summary.indexed, ["materials/books/controls.epub"]);
    const index = await loadIndex(root);
    const hit = searchIndex(index, "poles stable")[0];
    assert.equal(hit?.citation, "materials/books/controls.epub#chapter=1&section=2");
    assert.equal(readUnit(index, "materials/books/controls.epub", "chapter=1").units.length, 2);
    assert.equal(readUnit(index, "materials/books/controls.epub", "chapter=1&section=2").units.length, 1);
    assert.throws(() => readUnit(index, "materials/books/controls.epub", "chapter=9"), /chapter=4/);
    assert.deepEqual(outlineOf(index, "materials/books/controls.epub").units.map((unit) => unit.locator), ["chapter=1&section=1", "chapter=1&section=2", "chapter=2&section=1"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("DRM-protected EPUBs are refused, while font obfuscation alone is fine", async () => {
  const drm = `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/text/ch1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>`;
  await assert.rejects(epubUnits(await epub({ encryption: drm })), /DRM-protected/);
  const fonts = `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OEBPS/fonts/a.otf"/></enc:CipherData></enc:EncryptedData></encryption>`;
  assert.equal((await epubUnits(await epub({ encryption: fonts }))).length, 3);
});

test("plain HTML pages are split at their headings", () => {
  const units = htmlUnits("<html><head><title>Saved article</title></head><body><p>Intro words.</p><h2>First idea</h2><p>Alpha.</p><h3>Detail</h3><p>Beta.</p></body></html>");
  assert.deepEqual(units.map((unit) => [unit.locator, unit.label]), [["section=1", "Saved article"], ["section=2", "First idea"], ["section=3", "Detail"]]);
});

test("self-study courses record their origin and goal and get self-study instructions and skills", async () => {
  const root = await workspace();
  try {
    const plugin = await OpenLearnMaterials({ directory: root });
    const setup = JSON.parse(await plugin.tool.course_setup.execute({ title: "Italian", origin: "self", goal: "Hold a conversation on a trip" }, { directory: root }));
    assert.equal(setup.course.origin, "self");
    assert.match(setup.next, /materials\/books/);
    const manifest = await readCourseManifest(root);
    assert.equal(manifest?.goal, "Hold a conversation on a trip");
    const text = courseInstructions(manifest!);
    assert.match(text, /^## OpenLearn self-study course: Italian/m);
    assert.match(text, /The learner's goal: Hold a conversation on a trip/);
    assert.match(text, /Never choose a format for the learner because of the subject/);
    for (const name of ["self-study-setup", "subject-profile", "book-design"]) {
      assert.ok(COURSE_SKILLS.some((skill) => skill.name === name));
      assert.match(await readFile(join(root, ".opencode", "skills", name, "SKILL.md"), "utf8"), new RegExp(`name: "${name}"`));
    }
    const classCourse = await setUpCourseWorkspace(await workspace(), { title: "Physics" });
    assert.equal(classCourse.manifest.origin, "class");
    assert.doesNotMatch(courseInstructions(classCourse.manifest), /self-study/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const sampleMap = {
  title: "Linear algebra",
  goal: "Understand ML papers",
  units: [
    { id: "vectors", title: "Vectors", concepts: [
      { id: "vector-basics", title: "Vector basics", cites: ["materials/books/la.pdf#page=3"] },
      { id: "dot-product", title: "Dot product", requires: ["vector-basics"], mastery: "can explain it" },
    ] },
    { id: "matrices", title: "Matrices", concepts: [
      { id: "matrix-multiply", title: "Matrix multiplication", requires: ["dot-product"] },
      { id: "summation", title: "Summation notation", bridge: true },
    ] },
  ],
};

test("learning maps validate their structure, join tutor progress and say what is ready next", async () => {
  const root = await workspace();
  try {
    await setUpCourseWorkspace(root, { title: "LA", origin: "self" });
    await assert.rejects(saveLearningMap(root, { ...sampleMap, units: [{ id: "u", title: "U", concepts: [{ id: "a", title: "A", requires: ["missing"] }] }] }), /not in the map/);
    await assert.rejects(saveLearningMap(root, { ...sampleMap, units: [{ id: "u", title: "U", concepts: [{ id: "a", title: "A" }, { id: "a", title: "Again" }] }] }), /used twice/);
    await assert.rejects(saveLearningMap(root, { ...sampleMap, units: [{ id: "u", title: "U", concepts: [{ id: "a", title: "A", requires: ["b"] }, { id: "b", title: "B", requires: ["a"] }] }] }), /loop/);
    await assert.rejects(saveLearningMap(root, { ...sampleMap, units: [{ id: "Bad Id", title: "U", concepts: [] }] }), /lowercase/);

    await saveLearningMap(root, sampleMap);
    await mkdir(join(root, ".openlearn", "tutor"), { recursive: true });
    await writeFile(join(root, ".openlearn", "tutor", "vectors.json"), JSON.stringify({ topic: "Vectors", target: 4, subskills: [{ name: "Vector Basics", level: 3, checks: 2 }], updatedAt: new Date().toISOString() }));
    let view = await mapView(root);
    assert.deepEqual(view?.next, ["vector-basics", "summation"]);
    assert.equal(view?.concepts.find((concept) => concept.id === "vector-basics")?.level, 3);
    assert.equal(view?.concepts.find((concept) => concept.id === "dot-product")?.ready, false);

    await setConceptStatus(root, [{ id: "vector-basics", status: "done" }, { id: "summation", status: "skip" }]);
    view = await mapView(root);
    assert.deepEqual(view?.next, ["dot-product"]);
    await assert.rejects(setConceptStatus(root, [{ id: "nope", status: "done" }]), /Not in the map: nope/);

    const plugin = await OpenLearnMaterials({ directory: root });
    assert.match(await plugin.tool.course_state.execute({}, { directory: root }), /Learning map: Linear algebra[\s\S]*1 done, 0 learning, 2 to do, 1 skipped[\s\S]*Ready next: Dot product/);
    const saved = JSON.parse(await plugin.tool.map_save.execute({ map: { ...sampleMap, title: "Linear algebra for ML" } }, { directory: root }));
    assert.equal(saved.concepts, 4);
    assert.equal((await readLearningMap(root))?.title, "Linear algebra for ML");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("course packs carry the map without the learner's progress or goal, plus the book design and subject profile", async () => {
  const root = await workspace();
  const other = await workspace();
  try {
    await setUpCourseWorkspace(root, { title: "LA", origin: "self", goal: "private goal" });
    await saveLearningMap(root, sampleMap);
    await setConceptStatus(root, [{ id: "vector-basics", status: "done" }]);
    await writeFile(join(root, ".openlearn", "book-design.md"), "1. Opener\n2. ol-table\n");
    await writeFile(join(root, ".openlearn", "subject-profile.md"), "# Profile\n");
    const pack = await exportCoursePack(root);
    const entries = listZipEntries(pack.bytes);
    const read = async (name: string) => new TextDecoder().decode(await readZipEntryData(pack.bytes, entries.find((entry) => entry.name === name)!));
    const map = JSON.parse(await read(".openlearn/map.json"));
    assert.equal(map.goal, undefined);
    assert.ok(map.units.every((unit: { concepts: { status: string }[] }) => unit.concepts.every((concept) => concept.status === "todo")));
    assert.equal(JSON.parse(await read("course.json")).origin, "self");
    assert.doesNotMatch(await read("course.json"), /private goal/);
    assert.match(await read(".openlearn/book-design.md"), /ol-table/);

    const report = await importCoursePack(other, pack.bytes);
    assert.ok(report.added > 0);
    assert.equal((await readLearningMap(other))?.units.length, 2);
    assert.equal((await readCourseManifest(other))?.origin, "self");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  }
});

test("book blocks can show pictures and sound only from the course's own folders", async () => {
  const root = await workspace();
  const outside = await workspace();
  try {
    await setUpCourseWorkspace(root, { title: "Art", origin: "self" });
    await writeFile(join(root, "materials", "books", "plate.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await writeFile(join(root, "materials", "books", "notes.txt"), "text");
    await writeFile(join(root, ".openlearn", "secret.png"), "x");
    await writeFile(join(outside, "elsewhere.png"), "x");
    await symlink(join(outside, "elsewhere.png"), join(root, "materials", "books", "link.png"));
    const asset = await readStudioAsset(root, "materials/books/plate.png");
    assert.equal(asset.type, "image/png");
    assert.equal(asset.bytes.byteLength, 4);
    await assert.rejects(readStudioAsset(root, "materials/books/notes.txt"), /Only pictures/);
    await assert.rejects(readStudioAsset(root, ".openlearn/secret.png"), /must come from/);
    await assert.rejects(readStudioAsset(root, "materials/../../elsewhere.png"), /outside the course/);
    await assert.rejects(readStudioAsset(root, "materials/books/link.png"), /links outside/);
    await assert.rejects(readStudioAsset(root, "/etc/passwd.png"), /workspace-relative/);
    await assert.rejects(readStudioAsset(root, "materials/books/missing.png"), /does not exist/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
