import { build } from "vite"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { isAbsolute } from "node:path"
import { fileURLToPath } from "node:url"

const packageDir = fileURLToPath(new URL("..", import.meta.url))
const dist = new URL("../dist/", import.meta.url)
const scratch = new URL(`../dist-build-${process.pid}/`, import.meta.url)
await mkdir(dist, { recursive: true })

async function publish(name, contents) {
  const temporary = new URL(`${name}.tmp-${process.pid}`, dist)
  await writeFile(temporary, contents)
  await rename(temporary, new URL(name, dist))
}

try {
  await build({ root: packageDir, logLevel: "warn", build: { outDir: fileURLToPath(scratch) } })
  const html = await readFile(new URL("view.html", scratch), "utf8")
  await publish("view-html.js", `export const learnViewHtml = ${JSON.stringify(html)}\nexport default learnViewHtml\n`)
  await publish("view-html.d.ts", "export declare const learnViewHtml: string\nexport default learnViewHtml\n")
} finally {
  await rm(scratch, { recursive: true, force: true })
}

// Plain Node (the packaged desktop server) cannot load src/*.ts, so the
// entries it imports also ship as compiled ESM. Packages stay imports.
await build({
  root: packageDir,
  configFile: false,
  logLevel: "warn",
  build: {
    ssr: true,
    outDir: fileURLToPath(dist),
    emptyOutDir: false,
    target: "node22",
    minify: false,
    rollupOptions: {
      input: { index: "src/index.ts", "canvas-runner": "src/canvas-runner.ts" },
      external: (id, importer) => importer !== undefined && !id.startsWith(".") && !isAbsolute(id) && !id.startsWith("\0"),
      output: { format: "es", entryFileNames: "[name].js", chunkFileNames: "chunks/[name]-[hash].js" },
    },
  },
})
