import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";

export const PYODIDE_VERSION = "0.29.5";
const PYODIDE_CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}$/;
const MAX_BYTES = 80 * 1024 * 1024;
const TYPES: Record<string, string> = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".zip": "application/zip", ".whl": "application/octet-stream", ".tar": "application/x-tar" };
const pending = new Map<string, Promise<Uint8Array>>();

export const PYTHON_WORKER = `self.window = self;
let ready = null;
const boot = () => {
  if (!ready) {
    importScripts("./pyodide/pyodide.js");
    ready = loadPyodide({ indexURL: new URL("./pyodide/", self.location.href).href }).then(async (pyodide) => {
      await pyodide.runPythonAsync("import sys, io, base64");
      return pyodide;
    });
  }
  return ready;
};
const CAPTURE = "import sys, io\\n_ol_out, _ol_err = io.StringIO(), io.StringIO()\\nsys.stdout, sys.stderr = _ol_out, _ol_err\\n";
const FIGURES = "_ol_images = []\\nif 'matplotlib.pyplot' in sys.modules:\\n    import matplotlib.pyplot as _ol_plt\\n    for _ol_n in _ol_plt.get_fignums():\\n        _ol_b = io.BytesIO()\\n        _ol_plt.figure(_ol_n).savefig(_ol_b, format='png', bbox_inches='tight')\\n        _ol_images.append(base64.b64encode(_ol_b.getvalue()).decode())\\n    _ol_plt.close('all')\\n";
self.onmessage = async (event) => {
  const { id, code } = event.data || {};
  if (typeof id !== "string" || typeof code !== "string") return;
  try {
    const pyodide = await boot();
    await pyodide.loadPackagesFromImports(code);
    if (/matplotlib/.test(code)) await pyodide.runPythonAsync("import matplotlib; matplotlib.use('Agg')");
    await pyodide.runPythonAsync(CAPTURE);
    let result = null, error = null;
    try {
      const value = await pyodide.runPythonAsync(code);
      result = value === undefined || value === null ? null : String(value && value.toString ? value.toString() : value);
      if (value && typeof value.destroy === "function") value.destroy();
    } catch (cause) {
      error = String(cause && cause.message ? cause.message : cause);
    }
    await pyodide.runPythonAsync(FIGURES);
    const stdout = pyodide.globals.get("_ol_out").getvalue();
    const stderr = pyodide.globals.get("_ol_err").getvalue();
    const images = pyodide.globals.get("_ol_images").toJs();
    await pyodide.runPythonAsync("sys.stdout, sys.stderr = sys.__stdout__, sys.__stderr__");
    self.postMessage({ id, ok: true, value: { stdout, stderr, result, error, images } });
  } catch (cause) {
    self.postMessage({ id, ok: false, error: String(cause && cause.message ? cause.message : cause) });
  }
};
`;

export function pyodideFileType(name: string): string {
  return TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
}

async function download(name: string, path: string, fetcher: (input: string, init?: RequestInit) => Promise<Response>): Promise<Uint8Array> {
  const response = await fetcher(`${PYODIDE_CDN}${name}`, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`The Python runtime file ${name} could not be downloaded (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) throw new Error(`${name} is larger than expected.`);
  await mkdir(join(path, ".."), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, path);
  return bytes;
}

export async function pyodideFile(cacheDir: string, name: string, fetcher: (input: string, init?: RequestInit) => Promise<Response>): Promise<Uint8Array> {
  if (!FILE_NAME.test(name) || name.includes("..")) throw new Error("Unknown runtime file.");
  const path = join(cacheDir, `pyodide-${PYODIDE_VERSION}`, name);
  const cached = await readFile(path).catch(() => null);
  if (cached) return new Uint8Array(cached);
  const running = pending.get(path) ?? download(name, path, fetcher).finally(() => pending.delete(path));
  pending.set(path, running);
  return running;
}
