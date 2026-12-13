import { useMemo, useState } from "react"
import { createRoot } from "react-dom/client"
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react"
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps"
import { viewPayloadSchema, type ViewSpec } from "../spec.js"
import { GraphView } from "./graph.js"
import { DiagramView } from "./diagram.js"
import { StepsView } from "./steps.js"
import { ProgressView } from "./progress.js"
import { QuizView } from "./quiz.js"
import "./theme.css"

type ToolResult = { structuredContent?: unknown; isError?: boolean }

function readSpec(result: ToolResult): ViewSpec {
  if (result.isError) throw new Error("The view could not be drawn. The reply has the details.")
  const parsed = viewPayloadSchema.safeParse(result.structuredContent)
  if (!parsed.success) throw new Error("This result has no view to draw.")
  return parsed.data.spec
}

export function SpecView({ spec, onSendResults }: { spec: ViewSpec; onSendResults?: (text: string) => Promise<void> }) {
  if (spec.kind === "graph") return <GraphView spec={spec} />
  if (spec.kind === "diagram") return <DiagramView spec={spec} />
  if (spec.kind === "steps") return <StepsView spec={spec} />
  if (spec.kind === "quiz") return <QuizView spec={spec} onSendResults={onSendResults} />
  return <ProgressView spec={spec} />
}

function HostedView() {
  const [received, setReceived] = useState<{ spec: ViewSpec; revision: number } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [hostContext, setHostContext] = useState<McpUiHostContext>()
  const { app, error } = useApp({
    appInfo: { name: "OpenLearn view", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolresult = (result) => {
        try {
          const spec = readSpec(result)
          setReceived((previous) => ({ spec, revision: (previous?.revision ?? 0) + 1 }))
          setFailure(null)
        } catch (cause) {
          setReceived(null)
          setFailure(cause instanceof Error ? cause.message : "The view could not be drawn.")
        }
      }
      created.ontoolcancelled = () => setFailure("The view was cancelled.")
      created.onerror = () => setFailure("The host connection failed. Reopen the view to continue.")
      created.onhostcontextchanged = (change) => setHostContext({ ...created.getHostContext(), ...change })
    },
  })
  useHostStyles(app, hostContext ?? app?.getHostContext())
  if (error || failure) return <p className="status" role="status">{failure ?? "The host connection failed. Reopen the view to continue."}</p>
  if (!received) return <div className="placeholder" role="status" aria-label="Waiting for the view" />
  const sendResults = app
    ? async (text: string) => {
        const result = await app.sendMessage({ role: "user", content: [{ type: "text", text }] })
        if (result.isError) throw new Error("The host did not accept the results.")
      }
    : undefined
  return <SpecView key={received.revision} spec={received.spec} onSendResults={sendResults} />
}

function PreviewView({ source }: { source: string }) {
  const spec = useMemo(() => viewPayloadSchema.safeParse(JSON.parse(source)), [source])
  if (!spec.success) return <p className="status" role="status">The preview payload is not a valid view.</p>
  return <SpecView spec={spec.data.spec} />
}

const root = document.getElementById("root")
if (!root) throw new Error("The view root is missing.")
const preview = document.getElementById("openlearn-preview")?.textContent
createRoot(root).render(preview ? <PreviewView source={preview} /> : <HostedView />)
