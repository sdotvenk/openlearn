import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { learnViewHtml } from "../dist/view-html.js"
import { readTutorProgressFile } from "./progress-file.js"
import { createLearnMcpServer, type LearnMcpOptions } from "./server.js"

const USAGE = `openlearn-views: OpenLearn's graphs, diagrams, worked steps and tutor progress as an MCP server.

Usage:
  openlearn-views [--course <folder>]
  openlearn-views --http [--port 3917] [--host 127.0.0.1] [--allow-host <host>]... [--course <folder>]

Options:
  --course <folder>   Course folder; lets show_progress read .openlearn/tutor/*.json there
  --http              Serve Streamable HTTP at /mcp instead of stdio
  --port <n>          HTTP port (default 3917)
  --host <address>    HTTP bind address (default 127.0.0.1)
  --allow-host <h>    Extra Host header to accept, such as a tunnel's domain (repeatable)
  --help              Show this help
`

type HttpOptions = { port: number; host: string; allowHosts: string[] }

function serverOptions(course: string | undefined): LearnMcpOptions {
  if (!course) return { viewHtml: learnViewHtml }
  const root = resolve(course)
  return { viewHtml: learnViewHtml, readProgressFile: (file) => readTutorProgressFile(root, file) }
}

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const text = Buffer.concat(chunks).toString("utf8")
  return text ? JSON.parse(text) : undefined
}

function serveHttp(options: LearnMcpOptions, http: HttpOptions) {
  const allowedHosts = [`127.0.0.1:${http.port}`, `localhost:${http.port}`, `${http.host}:${http.port}`, ...http.allowHosts]
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://local").pathname
    if (path !== "/mcp") return reply(res, 404, { error: "not_found" })
    if (req.method !== "POST") return reply(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null })
    let body: unknown
    try {
      body = await readBody(req)
    } catch {
      return reply(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null })
    }
    const mcp = createLearnMcpServer(options)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      enableDnsRebindingProtection: true,
      allowedHosts,
    })
    res.on("close", () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  })
  server.listen(http.port, http.host, () => {
    process.stderr.write(`openlearn-views listening on http://${http.host}:${http.port}/mcp\n`)
  })
}

async function main() {
  const { values } = parseArgs({
    options: {
      course: { type: "string" },
      http: { type: "boolean", default: false },
      port: { type: "string", default: "3917" },
      host: { type: "string", default: "127.0.0.1" },
      "allow-host": { type: "string", multiple: true, default: [] },
      help: { type: "boolean", default: false },
    },
  })
  if (values.help) {
    process.stdout.write(USAGE)
    return
  }
  const options = serverOptions(values.course)
  if (values.http) {
    const port = Number.parseInt(values.port, 10)
    if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`Invalid --port ${values.port}`)
    serveHttp(options, { port, host: values.host, allowHosts: values["allow-host"] })
    return
  }
  await createLearnMcpServer(options).connect(new StdioServerTransport())
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
  process.exit(1)
})
