import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ServerConfig } from "../types.js";
import { openWorkServiceEnabled } from "../openwork-services.js";
import { runtimeDisabledProviderList, writeGlobalRuntimeOpencodeConfig } from "../runtime-opencode-config-store.js";
import { openlearnConfigDir } from "./profile.js";

const BUILT_IN_FREE_PROVIDER = "opencode";
const MARKER = "free-models-restored-v1";

export async function restoreFreeModelsInheritedFromOpenWork(
  config: ServerConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  if (openWorkServiceEnabled("models", env)) return false;
  const marker = join(openlearnConfigDir(env), MARKER);
  if (await readFile(marker, "utf8").then(() => true, () => false)) return false;
  const result = await writeGlobalRuntimeOpencodeConfig(config, (current) => {
    const disabled = runtimeDisabledProviderList(current);
    return disabled.includes(BUILT_IN_FREE_PROVIDER)
      ? { ...current, disabled_providers: disabled.filter((id) => id !== BUILT_IN_FREE_PROVIDER) }
      : current;
  });
  await mkdir(openlearnConfigDir(env), { recursive: true });
  await writeFile(marker, `${new Date().toISOString()}\n`);
  return result.changed;
}
