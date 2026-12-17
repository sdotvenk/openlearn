#!/usr/bin/env node
/**
 * Fails the desktop build when the packaged app would import a package it
 * does not ship. Every bare import in the Electron main process and the
 * compiled server must name a package that is either staged into
 * .electron-runtime/node_modules or in the desktop package's production
 * dependency closure (which electron-builder collects). Runs in seconds, after
 * staging and before electron-builder, so a missing package fails fast instead
 * of crashing the installed app ("Cannot find package ...").
 *
 * Usage: node scripts/check-packaged-imports.mjs
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Bundled by bun at build time (opencode plugins), or never loaded by Node.
const SKIP_DIRECTORIES = new Set(["node_modules", "opencode-plugins"]);
const IGNORED_SPECIFIERS = new Set(["electron"]);

export function packageNameOf(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

const IMPORT_PATTERNS = [
  /(?:^|[\s;}])(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g,
  /(?<![.\w$])import\(\s*["']([^"']+)["']\s*\)/g,
  /(?<![.\w$])require\(\s*["']([^"']+)["']\s*\)/g,
];

export function bareImports(source) {
  const found = new Set();
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("#")) continue;
      if (/^[a-z]+:/.test(specifier) || isBuiltin(specifier)) continue;
      if (IGNORED_SPECIFIERS.has(packageNameOf(specifier))) continue;
      found.add(specifier);
    }
  }
  return found;
}

function sourceFiles(directory, files = []) {
  if (!existsSync(directory)) return files;
  for (const entry of readdirSync(directory)) {
    if (SKIP_DIRECTORIES.has(entry)) continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) sourceFiles(path, files);
    else if (/\.(?:mjs|cjs|js)$/.test(entry) && !/\.test\.m?js$/.test(entry)) files.push(path);
  }
  return files;
}

/** Package names electron-builder ships from the desktop package's dependencies. */
function productionClosure(packageDirectory, names = new Set()) {
  const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8"));
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
    const installed = findInstalled(name, packageDirectory);
    if (!installed || names.has(`${name}\0${installed}`)) continue;
    names.add(`${name}\0${installed}`);
    productionClosure(installed, names);
  }
  return names;
}

function findInstalled(name, fromDirectory) {
  let current = fromDirectory;
  while (true) {
    const candidate = join(current, "node_modules", name, "package.json");
    if (existsSync(candidate)) return realpathSync(dirname(candidate));
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

const RUNTIME_CONDITIONS = ["node", "import", "default"];

function pickTarget(entry) {
  if (typeof entry === "string") return entry;
  if (!entry || typeof entry !== "object") return null;
  for (const condition of RUNTIME_CONDITIONS) {
    if (condition in entry) {
      const target = pickTarget(entry[condition]);
      if (target) return target;
    }
  }
  return null;
}

/** Where plain Node loads `specifier` from inside a staged package, or why it cannot. */
export function runtimeEntryProblem(packageDirectory, specifier) {
  const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8"));
  const subpath = `.${specifier.slice(packageNameOf(specifier).length)}`;
  let target;
  if (manifest.exports) {
    const exportsMap = typeof manifest.exports === "string" || Object.keys(manifest.exports).every((key) => !key.startsWith("."))
      ? { ".": manifest.exports }
      : manifest.exports;
    let entry = exportsMap[subpath];
    let wildcard = null;
    if (entry === undefined) {
      for (const [key, value] of Object.entries(exportsMap)) {
        const star = key.indexOf("*");
        if (star < 0) continue;
        const [prefix, suffix] = [key.slice(0, star), key.slice(star + 1)];
        if (subpath.startsWith(prefix) && subpath.endsWith(suffix) && subpath.length >= key.length - 1) {
          entry = value;
          wildcard = subpath.slice(prefix.length, subpath.length - suffix.length);
          break;
        }
      }
    }
    if (entry === undefined) return `no export for "${subpath}"`;
    target = pickTarget(entry);
    if (target && wildcard !== null) target = target.replaceAll("*", wildcard);
    if (!target) return `export "${subpath}" has no node/import/default target`;
  } else {
    if (subpath !== ".") return null;
    target = manifest.module ?? manifest.main ?? "index.js";
  }
  if (/\.(?:ts|tsx|mts|cts)$/.test(target) && !target.endsWith(".d.ts")) return `export "${subpath}" is TypeScript source (${target})`;
  if (!existsSync(join(packageDirectory, target))) return `export "${subpath}" points at missing ${target}`;
  return null;
}

export function checkPackagedImports({
  roots = [resolve(desktopRoot, "electron"), resolve(desktopRoot, "server", "dist")],
  stagedNodeModules = resolve(desktopRoot, ".electron-runtime", "node_modules"),
} = {}) {
  const shipped = new Set([...productionClosure(desktopRoot)].map((key) => key.split("\0")[0]));
  const isShipped = (name) => shipped.has(name) || existsSync(join(stagedNodeModules, name, "package.json"));
  const missing = new Map();
  for (const root of roots) {
    for (const file of sourceFiles(root)) {
      for (const specifier of bareImports(readFileSync(file, "utf8"))) {
        const name = packageNameOf(specifier);
        const staged = join(stagedNodeModules, name);
        if (existsSync(join(staged, "package.json"))) {
          const problem = runtimeEntryProblem(staged, specifier);
          if (!problem) continue;
          const key = `${specifier}: ${problem}`;
          missing.set(key, [...(missing.get(key) ?? []), relative(desktopRoot, file)]);
          continue;
        }
        if (isShipped(name)) continue;
        const importers = missing.get(name) ?? [];
        importers.push(relative(desktopRoot, file));
        missing.set(name, importers);
      }
    }
  }
  return missing;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const missing = checkPackagedImports();
  if (missing.size > 0) {
    const lines = [...missing].map(([name, importers]) => `  ${name}  (imported by ${importers.slice(0, 3).join(", ")}${importers.length > 3 ? ", ..." : ""})`);
    process.stderr.write(`The packaged app imports packages it does not ship, or cannot load:\n${lines.join("\n")}\nStage them in prepare-runtime-node-modules.mjs or add them to the desktop dependencies.\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ ok: true, checked: "packaged imports" })}\n`);
}
