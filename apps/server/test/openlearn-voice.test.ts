import assert from "node:assert/strict";
import { test } from "node:test";
import { queueVoiceActs, takeVoiceActs, voicePrompt, voiceTurnSchema } from "../src/openlearn/voice.js";

test("a voice turn with an app on screen tells the tutor its commands, view and targets", () => {
  const turn = voiceTurnSchema.parse({
    text: "why does it ring longer",
    threadId: "t1",
    stage: { app: "spring", title: "Spring", commands: [{ id: "damping", phrases: ["set damping to {value}"] }], targets: ["trace"], screen: "Damping 0.1, ringing for 8 seconds" },
  });
  const prompt = voicePrompt(turn, false);
  assert.match(prompt, /On screen: the app "Spring" \(id spring\)/);
  assert.match(prompt, /damping \("set damping to \{value\}"\)/);
  assert.match(prompt, /Targets you can point at: trace/);
  assert.match(prompt, /It shows: Damping 0\.1/);
  assert.doesNotMatch(prompt, /This conversation is spoken/);
  assert.match(voicePrompt(voiceTurnSchema.parse({ text: "hi" }), true), /voice\.commands/);
});

test("acts queued during a turn are taken once, by the turn that started before them", () => {
  const root = `/tmp/voice-${Date.now()}`;
  queueVoiceActs(root, "old", [{ command: "next" }]);
  const started = Date.now() + 1;
  while (Date.now() < started) { /* wait a tick */ }
  queueVoiceActs(root, "spring", [{ command: "damping", args: { value: 0.5 } }, { point: "trace", label: "slower decay" }]);
  assert.deepEqual(takeVoiceActs(root, started), [
    { app: "spring", act: { command: "damping", args: { value: 0.5 } } },
    { app: "spring", act: { point: "trace", label: "slower decay" } },
  ]);
  assert.deepEqual(takeVoiceActs(root, started), []);
});
