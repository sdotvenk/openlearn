import { build } from "vite"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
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
