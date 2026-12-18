import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bootPackagedApp } from "./packaged-boot.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
if (process.platform !== "linux") throw new Error("The fast packaged smoke gate currently targets Linux.");
const { values } = parseArgs({ options: {
  "artifact-only": { type: "boolean" },
  "server-built": { type: "boolean" },
} });
const target = { config: "electron-builder.yml", binary: "openlearn" };
const output = resolve(process.env.OPENWORK_PACKAGED_SMOKE_DIR || join(tmpdir(), `openlearn-packaged-smoke-${process.pid}`));
mkdirSync(output, { recursive: true });
const report = { commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(), phases: [], passed: false };
const started = performance.now();

function run(name, command, args, timeout, extraEnv = {}, cwd = repo) {
  const phaseStarted = performance.now();
  const result = spawnSync(command, args, {
    cwd, stdio: "inherit", timeout,
    env: { ...process.env, ...extraEnv },
  });
  const phase = { name, milliseconds: Math.round(performance.now() - phaseStarted), exitCode: result.status };
  report.phases.push(phase);
  console.log(`[packaged-smoke] ${JSON.stringify(phase)}`);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${name} failed (${result.signal || result.status})`);
}

function packageDesktop() {
  run("package", "pnpm", ["--dir", "apps/desktop", "exec", "electron-builder",
    "--config", target.config, "--linux", "--dir", "--publish", "never",
    `--config.directories.output=${output}`], 120_000,
  { CSC_IDENTITY_AUTO_DISCOVERY: "false" });
}

async function bootPackagedDesktop(name, binary, timeout) {
  const phaseStarted = performance.now();
  const boot = await bootPackagedApp({ binary, out: join(output, name), timeout });
  const phase = { name, milliseconds: Math.round(performance.now() - phaseStarted), passed: boot.passed, reason: boot.reason };
  report.phases.push(phase);
  console.log(`[packaged-smoke] ${JSON.stringify(phase)}`);
  if (!boot.passed) throw new Error(`${name} failed (${boot.reason})`);
}

try {
  if (!values["artifact-only"]) {
    run("prepare", process.execPath, ["apps/desktop/scripts/electron-build.mjs",
      ...(values["server-built"] ? ["--server-built"] : [])], 240_000);
    packageDesktop();
  }
  const binary = join(output, "linux-unpacked", target.binary);
  const resources = join(output, "linux-unpacked/resources");
  const archive = join(resources, "app.asar");
  if (!existsSync(archive)) throw new Error(`Missing packaged archive: ${archive}`);
  accessSync(binary, constants.X_OK);
  const sidecar = join(resources, "sidecars/opencode");
  accessSync(sidecar, constants.X_OK);
  run("sidecar", sidecar, ["--version"], 10_000, {}, output);
  const embedded = pathToFileURL(join(archive, "server/dist/embedded.js")).href;
  run("server-import", binary, ["--input-type=module", "-e",
    `const server = await import(${JSON.stringify(embedded)}); if (typeof server.startEmbeddedServer !== "function") throw new Error("Missing embedded server export");`],
  15_000, { ELECTRON_RUN_AS_NODE: "1", NODE_PATH: "", NODE_OPTIONS: "" }, output);
  run("engine-cold-start", binary, ["--test", join(repo, "apps/desktop/test/engine-cold-start.test.mjs")],
    45_000, {
      ELECTRON_RUN_AS_NODE: "1", NODE_PATH: "", NODE_OPTIONS: "",
      OPENWORK_TEST_EMBEDDED_MODULE_URL: embedded,
      OPENWORK_TEST_ENGINE_BIN: sidecar,
    }, output);
  await bootPackagedDesktop("desktop-boot", binary, 135_000);
  report.passed = true;
} finally {
  report.totalMilliseconds = Math.round(performance.now() - started);
  writeFileSync(join(output, "timing.json"), `${JSON.stringify(report, null, 2)}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Packaged desktop smoke\n\n${report.passed ? "Passed" : "Failed"}; ${Math.round(report.totalMilliseconds / 1000)} seconds after dependency setup${values["server-built"] ? " and server compilation" : ""}.\n\n| Phase | Seconds |\n| --- | ---: |\n${report.phases.map(p => `| ${p.name} | ${(p.milliseconds / 1000).toFixed(1)} |`).join("\n")}\n`);
  }
}
