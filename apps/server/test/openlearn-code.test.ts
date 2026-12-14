import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { saveActivity } from "../src/openlearn/activities.js";
import { codeImage, listCode, readCode, writeCode } from "../src/openlearn/code-store.js";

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
