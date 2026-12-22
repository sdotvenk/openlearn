import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { restoreFreeModelsInheritedFromOpenWork } from "../src/openlearn/inherited-settings.js";
import { readGlobalRuntimeOpencodeConfig, runtimeDisabledProviderList, writeGlobalRuntimeOpencodeConfig } from "../src/runtime-opencode-config-store.js";
import type { ServerConfig } from "../src/types.js";

function config(dir: string): ServerConfig {
  return { host: "127.0.0.1", port: 0, token: "test", hostToken: "host-test", configPath: join(dir, "server.json"),
    approval: { mode: "auto", timeoutMs: 1000 }, corsOrigins: [], workspaces: [], authorizedRoots: [], readOnly: false,
    startedAt: Date.now(), tokenSource: "generated", hostTokenSource: "generated", logFormat: "json", logRequests: false };
}

async function withDir(run: (dir: string, env: NodeJS.ProcessEnv) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "openlearn-inherited-"));
  try {
    await run(dir, { OPENLEARN_CONFIG_DIR: join(dir, "openlearn") });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function disabled(dir: string) {
  return runtimeDisabledProviderList(await readGlobalRuntimeOpencodeConfig(config(dir)));
}

test("free models switched off by OpenWork come back once, and a later choice to switch them off sticks", async () => {
  await withDir(async (dir, env) => {
    await writeGlobalRuntimeOpencodeConfig(config(dir), (current) => ({ ...current, disabled_providers: ["opencode", "ollama"] }));
    assert.equal(await restoreFreeModelsInheritedFromOpenWork(config(dir), env), true);
    assert.deepEqual(await disabled(dir), ["ollama"]);

    await writeGlobalRuntimeOpencodeConfig(config(dir), (current) => ({ ...current, disabled_providers: ["ollama", "opencode"] }));
    assert.equal(await restoreFreeModelsInheritedFromOpenWork(config(dir), env), false);
    assert.deepEqual(await disabled(dir), ["ollama", "opencode"]);
  });
});

test("free models stay off when OpenWork Models is turned on", async () => {
  await withDir(async (dir, env) => {
    await writeGlobalRuntimeOpencodeConfig(config(dir), (current) => ({ ...current, disabled_providers: ["opencode"] }));
    assert.equal(await restoreFreeModelsInheritedFromOpenWork(config(dir), { ...env, OPENLEARN_OPENWORK_SERVICES: "models" }), false);
    assert.deepEqual(await disabled(dir), ["opencode"]);
  });
});
