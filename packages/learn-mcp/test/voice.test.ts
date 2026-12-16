import assert from "node:assert/strict"
import { test } from "node:test"
import { matchVoiceCommand, normalizeSpeech, type VoiceCommand } from "../src/voice.js"

const COMMANDS: VoiceCommand[] = [
  { id: "next", phrases: ["next", "next step", "go on"] },
  { id: "back", phrases: ["back", "previous step"] },
  { id: "frequency", phrases: ["set the frequency to {value}", "frequency {value}"] },
  { id: "show", phrases: ["show {curve}"] },
  { id: "damping", phrases: ["more damping", "add damping"] },
]

test("spoken numbers become digits", () => {
  assert.equal(normalizeSpeech("Set it to twenty-five"), "set it to 25")
  assert.equal(normalizeSpeech("two point five hertz"), "2.5 hertz")
  assert.equal(normalizeSpeech("minus three"), "-3")
  assert.equal(normalizeSpeech("one hundred and twenty"), "120")
  assert.equal(normalizeSpeech("three and a half"), "3.5")
  assert.equal(normalizeSpeech("1,200 steps."), "1200 steps")
})

test("commands match with filler words and fill their slots", () => {
  assert.deepEqual(matchVoiceCommand("Next.", COMMANDS), { command: "next", args: {}, phrase: "next" })
  assert.equal(matchVoiceCommand("okay, next step please", COMMANDS)?.command, "next")
  assert.deepEqual(matchVoiceCommand("Can you set the frequency to two point five", COMMANDS)?.args, { value: 2.5 })
  assert.deepEqual(matchVoiceCommand("frequency forty", COMMANDS)?.args, { value: 40 })
  assert.deepEqual(matchVoiceCommand("show the sine wave", COMMANDS)?.args, { curve: "sine wave" })
  assert.equal(matchVoiceCommand("Add damping", COMMANDS)?.command, "damping")
})

test("questions that only mention a command go to the tutor", () => {
  assert.equal(matchVoiceCommand("why does the next step use the chain rule", COMMANDS), null)
  assert.equal(matchVoiceCommand("what happens if I go back", COMMANDS), null)
  assert.equal(matchVoiceCommand("", COMMANDS), null)
})
