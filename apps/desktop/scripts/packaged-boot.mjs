// Boots a packaged desktop build with a fresh profile, waits until the app
// window shows a working screen, and saves a screenshot of it.
//
// Usage (Linux, under a display such as xvfb-run):
//   node apps/desktop/scripts/packaged-boot.mjs --binary <path> --out <dir> [--timeout 120000]
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

/** Text that means the app failed instead of starting. */
export const CRASH_PATTERN = /Something went wrong|hit an unexpected error|Cannot find module|Maximum update depth exceeded|Could not start/i;

/** The app window's page target: the renderer, not DevTools or a blank helper page. */
export function appTarget(targets) {
  return targets.find((target) => target.type === "page"
    && target.webSocketDebuggerUrl
    && !/^(devtools:|chrome-extension:|about:blank$)/.test(target.url)) ?? null;
}

/** Whether a page snapshot shows a working app. */
export function verdict(snapshot) {
  if (!snapshot) return { ready: false, reason: "no snapshot yet" };
  if (CRASH_PATTERN.test(snapshot.text)) return { ready: false, failed: true, reason: `crash text: ${snapshot.text.match(CRASH_PATTERN)[0]}` };
  if (!snapshot.bridge) return { ready: false, reason: "desktop bridge missing" };
  if (snapshot.health !== 200) return { ready: false, reason: `local server health ${snapshot.health}` };
  if (snapshot.text.trim().length < 20) return { ready: false, reason: "page still empty" };
  return { ready: true, reason: "working screen" };
}

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.next = 1;
    this.pending = new Map();
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.fail(new Error(message.error.message));
      else waiter.done(message.result);
    });
    this.opened = new Promise((done, fail) => {
      this.socket.addEventListener("open", done, { once: true });
      this.socket.addEventListener("error", () => fail(new Error("CDP connection failed")), { once: true });
    });
  }

  async send(method, params = {}) {
    await this.opened;
    const id = this.next++;
    return new Promise((done, fail) => {
      this.pending.set(id, { done, fail });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() { this.socket.close(); }
}

const SNAPSHOT = `(async () => {
  const bridge = window.__OPENWORK_ELECTRON__;
  let health = 0;
  if (typeof bridge?.invokeDesktop === "function") {
    try {
      const info = await bridge.invokeDesktop("openworkServerInfo");
      health = (await fetch(info.baseUrl + "/health", { signal: AbortSignal.timeout(5000) })).status;
    } catch {}
  }
  return { bridge: typeof bridge?.invokeDesktop === "function", health, url: location.href, text: document.body?.innerText ?? "" };
})()`;

export async function bootPackagedApp({ binary, out, timeout = 120_000, settleMs = 4_000 }) {
  mkdirSync(out, { recursive: true });
  const home = mkdtempSync(join(tmpdir(), "openlearn-boot-home-"));
  const port = await freePort();
  const log = [];
  const child = spawn(binary, ["--no-sandbox"], {
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      OPENWORK_ELECTRON_REMOTE_DEBUG_PORT: String(port),
      ELECTRON_RUN_AS_NODE: "",
      NODE_OPTIONS: "",
      NODE_PATH: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  child.stdout.on("data", (chunk) => log.push(String(chunk)));
  child.stderr.on("data", (chunk) => log.push(String(chunk)));
  let exited = null;
  child.on("exit", (code, signal) => { exited = { code, signal }; });

  const started = performance.now();
  const report = { binary, port, passed: false, reason: "", milliseconds: 0, url: "" };
  let cdp = null;
  try {
    let last = { reason: "app window not open yet" };
    while (performance.now() - started < timeout) {
      if (exited) throw new Error(`the app exited early (${exited.signal ?? exited.code})`);
      await delay(1_000);
      if (!cdp) {
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json()).catch(() => []);
        const target = appTarget(targets);
        if (!target) continue;
        cdp = new Cdp(target.webSocketDebuggerUrl);
        await cdp.send("Runtime.enable");
      }
      const result = await cdp.send("Runtime.evaluate", { expression: SNAPSHOT, awaitPromise: true, returnByValue: true }).catch(() => null);
      const snapshot = result?.result?.value;
      last = verdict(snapshot);
      if (snapshot?.url) report.url = snapshot.url;
      if (last.failed) throw new Error(last.reason);
      if (last.ready) break;
    }
    if (!last.ready) throw new Error(`timed out: ${last.reason}`);
    await delay(settleMs);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(out, "packaged-app.png"), Buffer.from(shot.data, "base64"));
    const final = await cdp.send("Runtime.evaluate", { expression: SNAPSHOT, awaitPromise: true, returnByValue: true });
    const settled = verdict(final.result.value);
    if (!settled.ready) throw new Error(`after settling: ${settled.reason}`);
    report.passed = true;
    report.reason = settled.reason;
  } catch (error) {
    report.reason = error instanceof Error ? error.message : String(error);
  } finally {
    report.milliseconds = Math.round(performance.now() - started);
    cdp?.close();
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    await delay(1_000);
    try { process.kill(-child.pid, "SIGKILL"); } catch {}
    writeFileSync(join(out, "packaged-app.log"), log.join(""));
    writeFileSync(join(out, "packaged-boot.json"), `${JSON.stringify(report, null, 2)}\n`);
    rmSync(home, { recursive: true, force: true });
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    binary: { type: "string" },
    out: { type: "string" },
    timeout: { type: "string" },
  } });
  if (!values.binary || !values.out) throw new Error("Usage: packaged-boot.mjs --binary <path> --out <dir> [--timeout ms]");
  const report = await bootPackagedApp({ binary: resolve(values.binary), out: resolve(values.out), timeout: Number(values.timeout ?? 120_000) });
  console.log(`[packaged-boot] ${JSON.stringify(report)}`);
  process.exit(report.passed ? 0 : 1);
}
