import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { learnerProfileInstructions, learnerProfilePath, readLearnerProfile, writeLearnerProfile } from "../src/openlearn/profile.js";

test("a saved learner profile reads back and names the learner for the agent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openlearn-profile-"));
  try {
    const path = learnerProfilePath({ OPENLEARN_CONFIG_DIR: dir });
    assert.equal(await readLearnerProfile(path), null);
    assert.equal(learnerProfileInstructions(null), "");
    await writeLearnerProfile({ name: "  Ada  ", picture: "data:image/png;base64,AAAA" }, path);
    const profile = await readLearnerProfile(path);
    assert.deepEqual(profile, { name: "Ada", picture: "data:image/png;base64,AAAA" });
    assert.match(learnerProfileInstructions(profile), /The learner's name is Ada\./);
    assert.match(await readFile(path, "utf8"), /"name": "Ada"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a profile without a name or with a non-image picture is refused", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openlearn-profile-"));
  try {
    const path = learnerProfilePath({ OPENLEARN_CONFIG_DIR: dir });
    await assert.rejects(writeLearnerProfile({ name: "   " }, path));
    await assert.rejects(writeLearnerProfile({ name: "Ada", picture: "https://example.com/a.png" }, path));
    assert.equal(await readLearnerProfile(path), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
