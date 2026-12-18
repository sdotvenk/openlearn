import assert from "node:assert/strict";
import test from "node:test";
import { appTarget, verdict } from "./packaged-boot.mjs";

test("the app window is the first real page, not DevTools or a blank helper", () => {
  const targets = [
    { type: "page", url: "devtools://devtools/bundled/inspector.html", webSocketDebuggerUrl: "ws://a" },
    { type: "page", url: "about:blank", webSocketDebuggerUrl: "ws://b" },
    { type: "service_worker", url: "file:///app/sw.js", webSocketDebuggerUrl: "ws://c" },
    { type: "page", url: "file:///app/index.html#/session", webSocketDebuggerUrl: "ws://d" },
  ];
  assert.equal(appTarget(targets).webSocketDebuggerUrl, "ws://d");
  assert.equal(appTarget(targets.slice(0, 3)), null);
});

test("a working screen needs the desktop bridge, a healthy local server and visible content", () => {
  const working = { bridge: true, health: 200, text: "What do you need done? Describe your task" };
  assert.equal(verdict(working).ready, true);
  assert.equal(verdict(null).ready, false);
  assert.match(verdict({ ...working, bridge: false }).reason, /bridge/);
  assert.match(verdict({ ...working, health: 0 }).reason, /health 0/);
  assert.match(verdict({ ...working, text: "" }).reason, /empty/);
});

test("crash text fails the boot at once instead of waiting for the timeout", () => {
  for (const text of ["Something went wrong", "OpenLearn hit an unexpected error", "Error: Cannot find module 'zod'"]) {
    const result = verdict({ bridge: true, health: 200, text });
    assert.equal(result.ready, false);
    assert.equal(result.failed, true);
  }
});
