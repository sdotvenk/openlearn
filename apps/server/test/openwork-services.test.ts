import assert from "node:assert/strict";
import test from "node:test";
import { openWorkServiceEnabled } from "../src/openwork-services.js";
import { readRelaySettings } from "../src/free-auto/settings.js";

test("OpenWork hosted services are off unless OPENLEARN_OPENWORK_SERVICES names them", () => {
  assert.equal(openWorkServiceEnabled("models", {}), false);
  assert.equal(openWorkServiceEnabled("computers", { OPENLEARN_OPENWORK_SERVICES: "cloud" }), false);
  assert.equal(openWorkServiceEnabled("computers", { OPENLEARN_OPENWORK_SERVICES: "cloud,computers" }), true);
  assert.equal(openWorkServiceEnabled("analytics", { OPENLEARN_OPENWORK_SERVICES: "all" }), true);
});

test("the OpenWork Free relay stays off by default", () => {
  assert.equal(readRelaySettings({}).disabledByEnvironment, true);
  assert.equal(readRelaySettings({ OPENLEARN_OPENWORK_SERVICES: "models" }).disabledByEnvironment, false);
});
