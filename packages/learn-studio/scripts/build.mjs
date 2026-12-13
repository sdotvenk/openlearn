import react from "@vitejs/plugin-react"
import { build } from "vite"
import { viteSingleFile } from "vite-plugin-singlefile"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const dist = new URL("../dist/", import.meta.url)
const scratch = new URL(`../dist-build-${process.pid}/`, import.meta.url)
await mkdir(dist, { recursive: true })

async function publish(name, contents) {
  const temporary = new URL(`${name}.tmp-${process.pid}`, dist)
  await writeFile(temporary, contents)
  await rename(temporary, new URL(name, dist))
}

try {
  await build({
    root,
    logLevel: "warn",
    configFile: false,
    plugins: [react()],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: fileURLToPath(new URL("runtime/", scratch)),
      emptyOutDir: true,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      lib: { entry: fileURLToPath(new URL("../src/runtime/runtime.tsx", import.meta.url)), formats: ["iife"], name: "OpenLearnBook", fileName: () => "book-runtime.js" },
    },
  })
  const runtime = await readFile(new URL("runtime/book-runtime.js", scratch), "utf8")
  await publish("book-runtime.js", `export const bookRuntimeSource = ${JSON.stringify(runtime)}\nexport default bookRuntimeSource\n`)
  await publish("book-runtime.d.ts", "export declare const bookRuntimeSource: string\nexport default bookRuntimeSource\n")
  await build({
    root,
    logLevel: "warn",
    configFile: false,
    plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
    build: { outDir: fileURLToPath(new URL("studio/", scratch)), emptyOutDir: true, cssCodeSplit: false, assetsInlineLimit: 100_000_000, modulePreload: { polyfill: false }, rollupOptions: { input: fileURLToPath(new URL("../studio.html", import.meta.url)) } },
  })
  const html = await readFile(new URL("studio/studio.html", scratch), "utf8")
  await publish("studio-html.js", `export const learnStudioHtml = ${JSON.stringify(html)}\nexport default learnStudioHtml\n`)
  await publish("studio-html.d.ts", "export declare const learnStudioHtml: string\nexport default learnStudioHtml\n")
} finally {
  await rm(scratch, { recursive: true, force: true })
}
