import { useMemo } from "react"
import type { DiagramSpec } from "../spec.js"
import { layoutDiagram } from "../layout.js"

export function DiagramView({ spec }: { spec: DiagramSpec }) {
  const layout = useMemo(() => layoutDiagram(spec), [spec])
  return (
    <figure style={{ margin: 0 }}>
      <h1>{spec.title}</h1>
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label={spec.title} style={{ maxWidth: `${layout.width}px`, marginTop: 8 }}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="var(--muted)" />
          </marker>
        </defs>
        {layout.edges.map((edge, index) => (
          <g key={`e${index}`}>
            <path className="edge" d={edge.path} markerEnd="url(#arrow)" />
            {edge.label ? <text className="edge-label" x={edge.labelAt[0]} y={edge.labelAt[1]}>{edge.label}</text> : null}
          </g>
        ))}
        {layout.nodes.map((node) => (
          <g key={node.id} className={node.emphasis ? "node emphasis" : "node"}>
            <rect x={node.x} y={node.y} width={node.width} height={node.height} rx={8} />
            <text x={node.x + node.width / 2} y={node.y + 23} textAnchor="middle" fontWeight={600}>{node.label}</text>
            {node.noteLines.map((line, index) => (
              <text key={index} className="note" x={node.x + node.width / 2} y={node.y + 40 + index * 15} textAnchor="middle">{line}</text>
            ))}
          </g>
        ))}
      </svg>
      {spec.caption ? <figcaption className="caption">{spec.caption}</figcaption> : null}
    </figure>
  )
}
