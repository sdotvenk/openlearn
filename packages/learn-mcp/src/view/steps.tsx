import { useState } from "react"
import type { StepsSpec } from "../spec.js"

export function StepsView({ spec }: { spec: StepsSpec }) {
  const [shown, setShown] = useState(1)
  const total = spec.steps.length
  const done = shown >= total
  return (
    <section className="steps">
      <h1>{spec.title}</h1>
      {spec.problem ? <p className="problem">{spec.problem}</p> : null}
      <ol>
        {spec.steps.slice(0, shown).map((step, index) => (
          <li key={index} className={index === shown - 1 ? "step current" : "step"}>
            <h2><small>Step {index + 1}</small>{step.title}</h2>
            {step.body ? <p>{step.body}</p> : null}
            {step.work ? <pre>{step.work}</pre> : null}
          </li>
        ))}
      </ol>
      {done && spec.conclusion ? <p className="conclusion">{spec.conclusion}</p> : null}
      <div className="controls">
        <button type="button" onClick={() => setShown((value) => Math.max(1, value - 1))} disabled={shown <= 1}>Back</button>
        <button type="button" className="primary" onClick={() => setShown((value) => Math.min(total, value + 1))} disabled={done}>Next step</button>
        <button type="button" onClick={() => setShown(total)} disabled={done}>Show all</button>
        <span>{shown} of {total}</span>
      </div>
    </section>
  )
}
