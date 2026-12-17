import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bareImports, checkPackagedImports, runtimeEntryProblem } from "./check-packaged-imports.mjs";

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "packaged-imports-"));
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), typeof contents === "string" ? contents : JSON.stringify(contents));
  }
  return root;
}

test("bareImports finds static, dynamic and require imports but not builtins or member calls", () => {
  const found = bareImports(`
    import { a } from "pkg-a";
    export * from "@scope/pkg-b/sub";
    const c = await import("pkg-c");
    const d = require("pkg-d");
    import "./local.js";
    import fs from "node:fs";
    import path from "path";
    ObjC.import("AppKit");
  `);
  assert.deepEqual([...found].sort(), ["@scope/pkg-b/sub", "pkg-a", "pkg-c", "pkg-d"]);
});

test("a staged package whose export is TypeScript source cannot load", () => {
  const root = fixture({ "package.json": { name: "x", exports: { ".": { development: "./src/index.ts", default: "./src/index.ts" } } }, "src/index.ts": "" });
  assert.match(runtimeEntryProblem(root, "x"), /TypeScript source/);
});

test("wildcard exports resolve to their file", () => {
  const root = fixture({ "package.json": { name: "x", exports: { "./*": { import: "./dist/esm/*" } } }, "dist/esm/client/index.js": "" });
  assert.equal(runtimeEntryProblem(root, "x/client/index.js"), null);
  assert.match(runtimeEntryProblem(root, "x/client/missing.js"), /missing/);
});

test("an import of a package that is neither staged nor a dependency is reported", () => {
  const root = fixture({
    "server/dist/a.js": 'import { thing } from "not-shipped";\nimport { ok } from "staged";',
    "node_modules/staged/package.json": { name: "staged", exports: { ".": "./index.js" } },
    "node_modules/staged/index.js": "",
  });
  const missing = checkPackagedImports({ roots: [join(root, "server/dist")], stagedNodeModules: join(root, "node_modules") });
  assert.deepEqual([...missing.keys()], ["not-shipped"]);
});
