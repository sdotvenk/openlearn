import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { saveActivity } from "../src/openlearn/activities.js";
import { codeImage, codeNotebook, listCode, readCode, writeCode } from "../src/openlearn/code-store.js";
import { openInEditor, readEditor, writeEditor } from "../src/openlearn/code-editor.js";
import { appExec } from "../src/openlearn/app-exec.js";
import { saveApp } from "../src/openlearn/app-store.js";

async function course(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "openlearn-code-"));
  await saveActivity(root, {
    id: "lru-cache",
    title: "An LRU cache",
    kind: "project",
    parts: [{ id: "tests", prompt: "Make the tests pass.\nThen tidy up.", check: { kind: "tests", command: ["python3", "-m", "pytest", "-q"] } }],
    starter: [{ path: "cache.py", content: "class LRU:\n    pass\n" }, { path: "tests/test_cache.py", content: "def test_ok():\n    assert True\n" }],
  });
  await mkdir(join(root, "work", "lru-cache", "__pycache__"), { recursive: true });
  await writeFile(join(root, "work", "lru-cache", "__pycache__", "cache.cpython.pyc"), "x");
  await mkdir(join(root, "work", "lru-cache", "docs"), { recursive: true });
  await writeFile(join(root, "work", "lru-cache", "docs", "diagram.png"), "png");
  await mkdir(join(root, "work", "scratch"), { recursive: true });
  await writeFile(join(root, "work", "scratch", "notes.md"), "# notes\n");
  return root;
}

test("code projects list files under work/ and the activity's tests", async () => {
  const root = await course();
  const projects = await listCode(root);
  assert.deepEqual(projects.map((project) => project.folder), ["work/lru-cache", "work/scratch"]);
  const lru = projects[0];
  assert.equal(lru?.title, "An LRU cache");
  assert.equal(lru?.activityId, "lru-cache");
  assert.deepEqual(lru?.tests, [{ partId: "tests", title: "Make the tests pass.", command: "python3 -m pytest -q" }]);
  assert.deepEqual(lru?.files.map((file) => [file.path, file.kind]), [["work/lru-cache/cache.py", "text"], ["work/lru-cache/docs/diagram.png", "image"], ["work/lru-cache/tests/test_cache.py", "text"]]);
  assert.equal(projects[1]?.activityId, undefined);
});

test("code files read and write only inside work/", async () => {
  const root = await course();
  assert.equal((await readCode(root, "work/lru-cache/cache.py")).content, "class LRU:\n    pass\n");
  await writeCode(root, "work/lru-cache/cache.py", "class LRU:\n    size = 0\n");
  assert.equal(await readFile(join(root, "work", "lru-cache", "cache.py"), "utf8"), "class LRU:\n    size = 0\n");
  await writeCode(root, "work/lru-cache/extra/new.py", "x = 1\n");
  assert.equal(await readFile(join(root, "work", "lru-cache", "extra", "new.py"), "utf8"), "x = 1\n");
  await assert.rejects(readCode(root, "activities/lru-cache.json"), /under work/);
  await assert.rejects(readCode(root, "work/../activities/lru-cache.json"), /plain path/);
  await assert.rejects(writeCode(root, "/etc/passwd", ""), /plain path/);
  await assert.rejects(readCode(root, "work/lru-cache/docs/diagram.png"), /not text/);
  assert.equal((await codeImage(root, "work/lru-cache/docs/diagram.png")).type, "image/png");
  await assert.rejects(codeImage(root, "work/lru-cache/cache.py"), /not an image/);
  const outside = await mkdtemp(join(tmpdir(), "openlearn-outside-"));
  await writeFile(join(outside, "secret.txt"), "secret");
  await symlink(outside, join(root, "work", "escape"));
  await assert.rejects(readCode(root, "work/escape/secret.txt"), /outside the course/);
});

test("notebooks are read as cells with text, image and error outputs", async () => {
  const root = await course();
  const png = Buffer.from("png").toString("base64");
  await writeFile(join(root, "work", "scratch", "walk.ipynb"), JSON.stringify({
    metadata: { kernelspec: { display_name: "Python 3 (cv)", language: "python" } },
    cells: [
      { cell_type: "markdown", source: ["# Title\n", "Text"] },
      { cell_type: "code", execution_count: 1, source: "print(1)", outputs: [{ output_type: "stream", name: "stdout", text: ["1\n"] }, { output_type: "display_data", data: { "image/png": png, "text/html": "<script>x</script>", "text/plain": "<Figure>" } }] },
      { cell_type: "code", execution_count: 2, source: "boom", outputs: [{ output_type: "error", ename: "NameError", evalue: "boom", traceback: ["\u001b[0;31mNameError\u001b[0m: boom"] }, { output_type: "execute_result", data: { "text/html": "<b>x</b>" } }] },
    ],
  }));
  const notebook = await codeNotebook(root, "work/scratch/walk.ipynb");
  assert.equal(notebook.kernel, "Python 3 (cv)");
  assert.equal(notebook.cells[0]?.source, "# Title\nText");
  assert.deepEqual(notebook.cells[1]?.outputs, [{ type: "text", text: "1\n", stream: "stdout" }, { type: "image", mime: "image/png", data: png }]);
  assert.deepEqual(notebook.cells[2]?.outputs, [{ type: "error", text: "NameError: boom" }]);
  assert.equal((await listCode(root)).flatMap((project) => project.files).find((file) => file.path.endsWith("walk.ipynb"))?.kind, "notebook");
  await assert.rejects(readCode(root, "work/scratch/walk.ipynb"), /not text/);
  await writeFile(join(root, "work", "scratch", "bad.ipynb"), "{");
  await assert.rejects(codeNotebook(root, "work/scratch/bad.ipynb"), /not a Jupyter notebook/);
});

test("opening in an editor asks once for a custom command and checks the folder", async () => {
  const root = await course();
  assert.equal((await readEditor(root)).command, null);
  await writeEditor(root, { command: ["openlearn-no-such-editor", "--new-window"] });
  const first = await openInEditor(root, { folder: "work/lru-cache" });
  assert.ok("needsApproval" in first);
  assert.deepEqual(first.command, ["openlearn-no-such-editor", "--new-window", "work/lru-cache"]);
  await assert.rejects(openInEditor(root, { folder: "work/lru-cache", approve: true }), /not installed/);
  await assert.rejects(openInEditor(root, { folder: "work/lru-cache" }), /not installed/);
  await assert.rejects(openInEditor(root, { folder: "work/../.." }), /project folder/);
  await assert.rejects(openInEditor(root, { folder: "work/missing" }));
});

test("apps run commands in their own folder only after approval", async () => {
  const root = await course();
  await saveApp(root, { id: "lab", title: "Lab", glyph: "L", html: "<p>lab</p>" });
  const command = [process.execPath, "-e", "process.stdin.on('data', (d) => process.stdout.write(String(d).toUpperCase() + process.cwd().split(/[\\\\/]/).pop()))"];
  const asked = await appExec(root, "lab", { command, stdin: "hi " });
  assert.ok("needsApproval" in asked);
  assert.equal(asked.folder, "work/lab");
  const ran = await appExec(root, "lab", { command, stdin: "hi ", approve: true });
  assert.ok(!("needsApproval" in ran));
  assert.equal(ran.exitCode, 0);
  assert.equal(ran.stdout, "HI lab");
  const again = await appExec(root, "lab", { command, stdin: "yo " });
  assert.ok(!("needsApproval" in again) && again.stdout === "YO lab");
  assert.ok("needsApproval" in (await appExec(root, "lab", { command: [...command, "x"] })));
  await assert.rejects(appExec(root, "nope", { command }), /does not exist/);
});
