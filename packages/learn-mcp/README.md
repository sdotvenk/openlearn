# @openwork/learn-mcp

OpenLearn's visual explanations as an MCP server: `show_graph`, `show_diagram`,
`show_steps` and `show_progress`. Each tool returns an interactive view as an
[MCP App](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/)
(`ui://openlearn/views/v1/view.html`) plus a plain-text fallback, so it works in
any MCP host and renders inline in hosts that support MCP Apps.

Inside OpenLearn, openwork-server serves it automatically for course workspaces.
To use it elsewhere, build the standalone command:

```bash
pnpm --filter @openwork/learn-mcp build:cli   # writes dist/openlearn-views.mjs (needs bun)
```

## Claude desktop (stdio)

Add it to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "openlearn": {
      "command": "node",
      "args": ["/path/to/openlearn/packages/learn-mcp/dist/openlearn-views.mjs", "--course", "/path/to/my-course"]
    }
  }
}
```

`--course` is optional. With it, `show_progress` can read the tutor's progress
files in `<course>/.openlearn/tutor/*.json`; nothing else in the folder is readable.

## ChatGPT and other remote hosts (HTTP)

```bash
node dist/openlearn-views.mjs --http --port 3917 --course /path/to/my-course
```

This serves Streamable HTTP at `http://127.0.0.1:3917/mcp`. Remote hosts such as
ChatGPT's developer-mode connectors need an HTTPS URL, so put a tunnel in front
of it and allow the tunnel's host name:

```bash
node dist/openlearn-views.mjs --http --allow-host my-tunnel.example.com
```

Requests with any other `Host` header are refused. The server has no sign-in of
its own, and every tool is read-only.
