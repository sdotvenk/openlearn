import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createLearnMcpServer, readTutorProgressFile } from "@openwork/learn-mcp";
import { learnViewHtml } from "@openwork/learn-mcp/view-html";
import { readRuntimeOpencodeConfig, runtimeMcpMap, writeRuntimeOpencodeConfig } from "../runtime-opencode-config-store.js";
import type { ServerConfig, WorkspaceInfo } from "../types.js";
import { readCourseManifest } from "./course.js";

export const OPENLEARN_MCP_NAME = "openlearn";

const secrets = new WeakMap<ServerConfig, Buffer>();

function secret(config: ServerConfig): Buffer {
  const existing = secrets.get(config);
  if (existing) return existing;
  const created = randomBytes(32);
  secrets.set(config, created);
  return created;
}

export function learnMcpPath(workspaceId: string): string {
  return `/openlearn/mcp/${encodeURIComponent(workspaceId)}`;
}

export function learnMcpToken(config: ServerConfig, workspaceId: string): string {
  return createHmac("sha256", secret(config)).update(`openlearn\0${workspaceId}`).digest("base64url");
}

export function learnMcpRuntimeEntry(config: ServerConfig, workspaceId: string): Record<string, unknown> {
  return {
    type: "remote",
    url: `http://127.0.0.1:${config.port}${learnMcpPath(workspaceId)}`,
    enabled: true,
    headers: { Authorization: `Bearer ${learnMcpToken(config, workspaceId)}` },
    oauth: false,
  };
}

function sameEntry(left: Record<string, unknown> | undefined, right: Record<string, unknown>): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function ensureLearnMcpRuntimeEntry(config: ServerConfig, workspace: Pick<WorkspaceInfo, "id" | "path">): Promise<boolean> {
  const isCourse = await readCourseManifest(workspace.path).then((manifest) => manifest !== null, () => false);
  const current = runtimeMcpMap(await readRuntimeOpencodeConfig(config, workspace.id))[OPENLEARN_MCP_NAME];
  const wanted = learnMcpRuntimeEntry(config, workspace.id);
  if (isCourse ? sameEntry(current, wanted) : current === undefined) return false;
  await writeRuntimeOpencodeConfig(config, workspace.id, (runtime) => {
    const others = Object.fromEntries(Object.entries(runtimeMcpMap(runtime)).filter(([name]) => name !== OPENLEARN_MCP_NAME));
    return { ...runtime, mcp: isCourse ? { ...others, [OPENLEARN_MCP_NAME]: wanted } : others };
  });
  return true;
}

function authorized(config: ServerConfig, request: Request, workspaceId: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const supplied = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = Buffer.from(learnMcpToken(config, workspaceId));
  return supplied.byteLength === expected.byteLength && timingSafeEqual(supplied, expected);
}

export async function handleLearnMcpRequest(config: ServerConfig, request: Request, workspaceId: string): Promise<Response> {
  const workspace = config.workspaces.find((entry) => entry.id === workspaceId);
  if (!workspace || !authorized(config, request, workspaceId)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const server = createLearnMcpServer({
    viewHtml: learnViewHtml,
    readProgressFile: (file) => readTutorProgressFile(workspace.path, file),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    enableDnsRebindingProtection: true,
    allowedHosts: [`127.0.0.1:${config.port}`, `localhost:${config.port}`],
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
