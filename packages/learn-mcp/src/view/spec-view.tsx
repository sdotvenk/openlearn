import type { ViewSpec } from "../spec.js"
import { DiagramView } from "./diagram.js"
import { GraphView } from "./graph.js"
import { ProgressView } from "./progress.js"
import { QuizView } from "./quiz.js"
import { StepsView } from "./steps.js"

export function SpecView({ spec, onSendResults }: { spec: ViewSpec; onSendResults?: (text: string) => Promise<void> }) {
  if (spec.kind === "graph") return <GraphView spec={spec} />
  if (spec.kind === "diagram") return <DiagramView spec={spec} />
  if (spec.kind === "steps") return <StepsView spec={spec} />
  if (spec.kind === "quiz") return <QuizView spec={spec} onSendResults={onSendResults} />
  return <ProgressView spec={spec} />
}
