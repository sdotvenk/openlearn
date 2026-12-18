import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CHECKS, runPool, selectChecks, skipReason } from "./check.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("every check names a script that exists and says how to fix a failure", () => {
  for (const check of CHECKS) {
    assert.ok(check.fix.length > 20, `${check.name} has no fix`);
    const script = check.command.find((part) => /\.(mjs|ts)$/.test(part));
    const dir = check.command.indexOf("--dir");
    const cwd = dir >= 0 ? resolve(root, check.command[dir + 1]) : root;
    if (script) assert.ok(existsSync(resolve(cwd, script)), `${check.name}: ${script} is missing`);
  }
});

test("CI runs pnpm check, so every check here is a required CI check", () => {
  const workflow = readFileSync(resolve(root, ".github/workflows/openlearn-ci.yml"), "utf8");
  assert.match(workflow, /^\s+run: pnpm check$/m);
  for (const name of [
    "typecheck",
    "openlearn-server",
    "learn-canvas",
    "learn-studio-build",
    "desktop-packaging-order",
    "desktop-electron",
    "desktop-updater",
    "browser-secrets",
    "outbound-access",
    "app-structure",
    "package-names",
    "code-habits",
    "prose-habits",
  ]) {
    assert.ok(CHECKS.some((check) => check.name === name), `pnpm check is missing required check: ${name}`);
  }
});

test("the desktop updater check runs every updater suite", () => {
  const desktop = JSON.parse(readFileSync(resolve(root, "apps/desktop/package.json"), "utf8"));
  for (const suite of ["managed-updates", "update-policy", "update-grace", "updater"]) {
    assert.ok(desktop.scripts["test:updater"].split(/\s+/).includes(`./electron/${suite}.test.mjs`), `test:updater no longer runs ${suite}`);
  }
});

test("the packaged desktop's import check runs with the packaging tests", () => {
  const check = CHECKS.find(({ name }) => name === "desktop-packaging-order");
  assert.ok(check.command.includes("apps/desktop/scripts/check-packaged-imports.test.mjs"));
});

test("a check whose tool is absent is skipped, not failed", () => {
  const check = { name: "helm-check", command: ["helm"], needs: "helm", fix: "Install Helm." };
  assert.equal(skipReason(check, { has: () => false }), "helm is not installed");
  assert.equal(skipReason(check, { has: () => true }), null);
});

test("checks run at most the given number at once, and results keep their order", async () => {
  let running = 0;
  let peak = 0;
  const checks = Array.from({ length: 7 }, (_, index) => ({ name: `c${index}` }));
  const results = await runPool(checks, 3, async (check) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((done) => setTimeout(done, 5));
    running -= 1;
    return check.name;
  });
  assert.equal(peak, 3);
  assert.deepEqual(results, checks.map((check) => check.name));
});

test("an unknown check name is an error that lists the known ones", () => {
  assert.throws(() => selectChecks(["typo"]), /Unknown check: typo\. Known: typecheck/);
  assert.deepEqual(selectChecks(["i18n"]).map((check) => check.name), ["i18n"]);
});

await import("./check-repository-policy.test.mjs");
const { checkRepositoryPolicy } = await import("./check-repository-policy.mjs");
test("tracked files obey package manager and generated contract policy", () => {
  assert.deepEqual(checkRepositoryPolicy(), []);
});
await import("./instructions/inventory.test.mjs");
await import("./instructions/protocol.test.mjs");
