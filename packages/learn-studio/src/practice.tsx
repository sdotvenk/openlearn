import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { StudioApiError, api, apiParsed, apiUploadFile } from "./api.js"
import { renderMath } from "./runtime/math.js"

const levelSchema = z.object({ points: z.number(), description: z.string() })
const criterionSchema = z.object({ name: z.string(), levels: z.array(levelSchema) })
const checkSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("choice"), choices: z.array(z.string()), multiple: z.boolean() }),
  z.object({ kind: z.literal("numeric"), unit: z.string().optional() }),
  z.object({ kind: z.literal("short") }),
  z.object({ kind: z.literal("expression"), variables: z.array(z.string()) }),
  z.object({ kind: z.literal("tests"), command: z.array(z.string()), cwd: z.string(), timeoutSeconds: z.number(), folder: z.string() }),
  z.object({ kind: z.literal("rubric"), criteria: z.array(criterionSchema) }),
  z.object({ kind: z.literal("self"), max: z.number(), labels: z.array(z.string()).optional() }),
  z.object({ kind: z.literal("upload"), criteria: z.array(criterionSchema), max: z.number() }),
])
const partSchema = z.object({ id: z.string(), prompt: z.string(), check: checkSchema, hint: z.string().optional(), explanation: z.string().optional(), due: z.string().optional() })
const summarySchema = z.object({
  id: z.string(), title: z.string(), kind: z.string(), status: z.enum(["draft", "accepted", "archived"]), origin: z.string(), concepts: z.array(z.string()),
  parts: z.number(), partsTried: z.number(), lastAt: z.string().optional(), lastScore: z.number().optional(), bestScore: z.number().optional(), due: z.boolean(), nextDue: z.string().optional(),
  milestone: z.object({ part: z.string(), due: z.string() }).optional(),
})
const attemptSchema = z.object({
  id: z.string(), at: z.string(), partId: z.string(), answer: z.string(), score: z.number(), max: z.number(), correct: z.boolean().optional(), feedback: z.string(), gradedBy: z.string(),
  details: z.array(z.object({ name: z.string(), points: z.number(), max: z.number(), why: z.string() })), disputed: z.string().optional(),
})
const listSchema = z.object({ summaries: z.array(summarySchema), invalid: z.array(z.object({ file: z.string(), error: z.string() })) })
const detailSchema = z.object({
  activity: z.object({ id: z.string(), title: z.string(), kind: z.string(), prompt: z.string(), status: z.enum(["draft", "accepted", "archived"]), starter: z.array(z.string()), parts: z.array(partSchema), cites: z.array(z.string()) }).passthrough(),
  attempts: z.array(attemptSchema),
  summary: summarySchema,
})
const needsSelfSchema = z.object({ needs: z.literal("self"), modelAnswer: z.string().optional(), file: z.string().optional(), max: z.number() })
const approvalSchema = z.object({ needsApproval: z.literal(true), command: z.array(z.string()), folder: z.string() })
const submitResultSchema = z.union([needsSelfSchema, detailSchema.extend({ attempt: attemptSchema })])

type Summary = z.infer<typeof summarySchema>
type Detail = z.infer<typeof detailSchema>
type Part = z.infer<typeof partSchema>
type Attempt = z.infer<typeof attemptSchema>

function MathText(props: { text: string; className?: string }) {
  const node = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!node.current) return
    node.current.textContent = props.text
    renderMath(node.current)
  }, [props.text])
  return <div ref={node} className={props.className ?? "prose-text"} />
}

function percent(value: number | undefined): string {
  return value === undefined ? "" : `${Math.round(value * 100)}%`
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function Result({ attempt, activityId, onChanged }: { attempt: Attempt; activityId: string; onChanged: () => void }) {
  const [note, setNote] = useState("")
  const [open, setOpen] = useState(false)
  return (
    <div className={attempt.correct === false || (attempt.max > 0 && attempt.score / attempt.max < 0.5) ? "result miss" : "result"} role="status">
      <div><strong>{attempt.score} / {attempt.max}</strong>
      <span className="hint"> · {attempt.gradedBy === "self" ? "your grade" : attempt.gradedBy === "model" ? "graded against the rubric" : attempt.gradedBy === "tests" ? "test run" : attempt.gradedBy === "tutor" ? "recorded by the tutor" : "checked"}</span></div>
      {attempt.details.length ? <ul className="criteria">{attempt.details.map((entry) => <li key={entry.name}><strong>{entry.name}</strong> {entry.points}/{entry.max}: {entry.why}</li>)}</ul> : null}
      {attempt.feedback ? (attempt.gradedBy === "tests" ? <pre className="output">{attempt.feedback}</pre> : <MathText text={attempt.feedback} />) : null}
      {attempt.gradedBy === "model" ? (
        attempt.disputed ? <p className="hint">You disputed this: {attempt.disputed}. The tutor will look at it.</p> : open ? (
          <form className="row" onSubmit={(event) => { event.preventDefault(); if (note.trim()) void api(`/activities/${activityId}/attempts/${attempt.id}/dispute`, { body: { note } }).then(onChanged) }}>
            <input aria-label="What the grade missed" placeholder="What did the grade miss?" value={note} onChange={(event) => setNote(event.target.value)} />
            <button type="submit">Send to tutor</button>
          </form>
        ) : <button type="button" onClick={() => setOpen(true)}>Dispute this grade</button>
      ) : null}
    </div>
  )
}

function PartView({ activityId, part, last, onResult, onReload }: { activityId: string; part: Part; last?: Attempt; onResult: (detail: Detail) => void; onReload: () => void }) {
  const [answer, setAnswer] = useState("")
  const [choices, setChoices] = useState<number[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selfStep, setSelfStep] = useState<z.infer<typeof needsSelfSchema> | null>(null)
  const [approval, setApproval] = useState<z.infer<typeof approvalSchema> | null>(null)
  const [showHint, setShowHint] = useState(false)
  const check = part.check

  const submit = (extra: { selfScore?: number; answer?: string } = {}) => {
    setBusy(check.kind === "rubric" ? "Grading against the rubric…" : "Checking…")
    setError(null)
    const payload = { ...(answer ? { answer } : {}), ...(check.kind === "choice" ? { choices } : {}), ...extra }
    apiParsed(submitResultSchema, `/activities/${activityId}/parts/${part.id}/submit`, { body: payload }).then((result) => {
      if ("needs" in result) setSelfStep(result)
      else {
        setSelfStep(null)
        onResult(result)
      }
    }, (cause: unknown) => setError(message(cause))).finally(() => setBusy(null))
  }

  const run = (approve: boolean) => {
    setBusy("Running the tests…")
    setError(null)
    api(`/activities/${activityId}/parts/${part.id}/run`, { body: { approve } }).then((result) => {
      setApproval(null)
      onResult(detailSchema.parse(result))
    }, (cause: unknown) => {
      if (cause instanceof StudioApiError) {
        const parsed = approvalSchema.safeParse(cause.data)
        if (parsed.success) {
          setApproval(parsed.data)
          return
        }
      }
      setError(message(cause))
    }).finally(() => setBusy(null))
  }

  const upload = (file: File) => {
    setBusy(check.kind === "upload" && check.criteria.length ? "Uploading and grading…" : "Uploading…")
    setError(null)
    apiUploadFile(`/activities/${activityId}/parts/${part.id}/upload`, file).then((result) => {
      const parsed = submitResultSchema.parse(result)
      if ("needs" in parsed) setSelfStep(parsed)
      else onResult(parsed)
    }, (cause: unknown) => setError(message(cause))).finally(() => setBusy(null))
  }

  const scale = (max: number, labels?: string[]) => (
    <div className="scale" role="group" aria-label="Your score">
      {Array.from({ length: max + 1 }, (_, score) => (
        <button key={score} type="button" onClick={() => submit({ selfScore: score, ...(selfStep?.file ? { answer: selfStep.file } : {}) })}>{labels?.[score] ?? score}</button>
      ))}
    </div>
  )

  return (
    <li className="part">
      <MathText text={part.prompt} />
      {part.due ? <p className="hint">Milestone: {part.due}</p> : null}
      {check.kind === "choice" ? (
        <div className="choices">
          {check.choices.map((choice, index) => (
            <label key={index} className={choices.includes(index) ? "choice picked" : "choice"}>
              <input type={check.multiple ? "checkbox" : "radio"} name={`${activityId}-${part.id}`} checked={choices.includes(index)} onChange={() => setChoices(check.multiple ? (choices.includes(index) ? choices.filter((entry) => entry !== index) : [...choices, index]) : [index])} />
              <MathText text={choice} className="inline-text" />
            </label>
          ))}
        </div>
      ) : null}
      {check.kind === "numeric" || check.kind === "expression" ? (
        <div className="row">
          <input aria-label="Your answer" value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder={check.kind === "expression" ? `An expression in ${check.variables.join(", ")}, such as 2*x^2` : "A number"} onKeyDown={(event) => { if (event.key === "Enter" && answer.trim()) submit() }} />
          {check.kind === "numeric" && check.unit ? <span>{check.unit}</span> : null}
        </div>
      ) : null}
      {check.kind === "short" || check.kind === "rubric" ? <textarea aria-label="Your answer" rows={check.kind === "rubric" ? 8 : 2} value={answer} onChange={(event) => setAnswer(event.target.value)} /> : null}
      {check.kind === "rubric" || (check.kind === "upload" && check.criteria.length) ? (
        <details className="rubric"><summary>Rubric</summary><ul>{check.criteria.map((criterion) => <li key={criterion.name}><strong>{criterion.name}</strong>: {criterion.levels.map((level) => `${level.points} ${level.description}`).join(" · ")}</li>)}</ul></details>
      ) : null}
      {check.kind === "tests" ? <p className="hint">Work in <code>{check.folder}</code>, then run <code>{check.command.join(" ")}</code>.</p> : null}
      {approval ? (
        <div className="approval" role="alertdialog" aria-label="Run this command?">
          <p>This runs on your computer, in <code>{approval.folder}</code>:</p>
          <pre className="output">{approval.command.join(" ")}</pre>
          <div className="row"><button type="button" className="primary" onClick={() => run(true)}>Run it</button><button type="button" onClick={() => setApproval(null)}>Cancel</button></div>
        </div>
      ) : null}
      {selfStep ? (
        <div className="self-step">
          {selfStep.modelAnswer ? <><p className="hint">Compare with the model answer:</p><MathText text={selfStep.modelAnswer} className="model-answer" /></> : null}
          {selfStep.file ? <p className="hint">Saved {selfStep.file}. How did it go?</p> : null}
          {check.kind === "short" ? <div className="scale"><button type="button" onClick={() => submit({ selfScore: 1 })}>I had it</button><button type="button" onClick={() => submit({ selfScore: 0 })}>Not yet</button></div> : scale(selfStep.max, check.kind === "self" ? check.labels : undefined)}
        </div>
      ) : null}
      <div className="row actions">
        {check.kind === "tests" ? <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => run(false)}>Run tests</button> : null}
        {check.kind === "upload" ? <label className="file-button">Upload work<input type="file" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) upload(file); event.target.value = "" }} /></label> : null}
        {check.kind === "self" && !selfStep ? <button type="button" className="primary" onClick={() => submit()}>Grade myself</button> : null}
        {["choice", "numeric", "expression", "short", "rubric"].includes(check.kind) && !selfStep ? <button type="button" className="primary" disabled={Boolean(busy) || (check.kind === "choice" ? !choices.length : !answer.trim())} onClick={() => submit()}>{check.kind === "rubric" ? "Get feedback" : "Check"}</button> : null}
        {part.hint && !showHint ? <button type="button" onClick={() => setShowHint(true)}>Hint</button> : null}
        {busy ? <span className="hint">{busy}</span> : null}
      </div>
      {showHint && part.hint ? <MathText text={part.hint} className="hint-text" /> : null}
      {error ? <p className="voice-error" role="alert">{error}</p> : null}
      {last ? <Result attempt={last} activityId={activityId} onChanged={onReload} /> : null}
    </li>
  )
}

function ActivityView({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => apiParsed(detailSchema, `/activities/${id}`).then(setDetail, (cause: unknown) => setError(message(cause)))
  useEffect(() => { void load() }, [id])
  if (error) return <p className="voice-error pad">{error}</p>
  if (!detail) return <p className="status pad">Loading…</p>
  const latest = new Map<string, Attempt>()
  for (const attempt of detail.attempts) latest.set(attempt.partId, attempt)
  const setStatus = (status: "accepted" | "archived" | "draft") => void apiParsed(detailSchema, `/activities/${id}/status`, { body: { status } }).then((next) => { setDetail(next); onChanged() })
  const { activity, summary } = detail
  return (
    <div className="activity">
      <div className="activity-head">
        <button type="button" onClick={onBack}>‹ All practice</button>
        <h2>{activity.title}</h2>
        <span className="chip">{activity.kind}</span>
        {activity.status === "draft" ? <span className="chip draft">Proposed</span> : null}
        <span className="hint">{summary.partsTried}/{summary.parts} parts tried{summary.lastScore !== undefined ? ` · last ${percent(summary.lastScore)}` : ""}{summary.nextDue ? ` · next ${new Date(summary.nextDue).toLocaleDateString()}` : ""}</span>
        <span className="activity-actions">
          {activity.status === "draft" ? <button type="button" className="primary" onClick={() => setStatus("accepted")}>Accept</button> : null}
          {activity.status !== "archived" ? <button type="button" onClick={() => { setStatus("archived"); onBack() }}>{activity.status === "draft" ? "Remove" : "Archive"}</button> : <button type="button" onClick={() => setStatus("accepted")}>Restore</button>}
        </span>
      </div>
      {activity.prompt ? <MathText text={activity.prompt} /> : null}
      {activity.starter.length ? <p className="hint">Starter files: {activity.starter.map((file) => <code key={file}>{file} </code>)}</p> : null}
      {activity.status === "archived" ? null : (
        <ol className="parts">
          {activity.parts.map((part) => <PartView key={part.id} activityId={activity.id} part={part} last={latest.get(part.id)} onResult={(next) => { setDetail(next); onChanged() }} onReload={() => void load()} />)}
        </ol>
      )}
      {activity.cites.length ? <p className="hint">Source: {activity.cites.join("; ")}</p> : null}
    </div>
  )
}

export function PracticeView(props: { initial?: string }) {
  const [list, setList] = useState<z.infer<typeof listSchema> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(props.initial && props.initial !== "all" ? props.initial : null)
  const [showArchived, setShowArchived] = useState(false)
  const load = () => apiParsed(listSchema, "/activities").then(setList, (cause: unknown) => setError(message(cause)))
  useEffect(() => { void load() }, [])
  if (open) return <ActivityView id={open} onBack={() => { setOpen(null); void load() }} onChanged={() => void load()} />
  if (error) return <p className="voice-error pad">{error}</p>
  if (!list) return <p className="status pad">Loading…</p>
  const groups: { title: string; items: Summary[] }[] = [
    { title: "Due", items: list.summaries.filter((entry) => entry.status === "accepted" && entry.due) },
    { title: "Proposed by the tutor", items: list.summaries.filter((entry) => entry.status === "draft") },
    { title: "All practice", items: list.summaries.filter((entry) => entry.status === "accepted" && !entry.due) },
    ...(showArchived ? [{ title: "Archived", items: list.summaries.filter((entry) => entry.status === "archived") }] : []),
  ].filter((group) => group.items.length)
  if (!list.summaries.length && !list.invalid.length) return <div className="empty"><h2>No practice yet</h2></div>
  return (
    <div className="practice">
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          <ul className="activity-list">
            {group.items.map((entry) => (
              <li key={entry.id}>
                <button type="button" onClick={() => setOpen(entry.id)}>
                  <strong>{entry.title}</strong>
                  <span className="chip">{entry.kind}</span>
                  <span className="hint">{entry.partsTried}/{entry.parts} parts{entry.lastScore !== undefined ? ` · last ${percent(entry.lastScore)}` : ""}{entry.milestone ? ` · milestone ${entry.milestone.due}` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {list.summaries.some((entry) => entry.status === "archived") ? <button type="button" onClick={() => setShowArchived(!showArchived)}>{showArchived ? "Hide archived" : "Show archived"}</button> : null}
      {list.invalid.length ? <p className="voice-error">Could not read: {list.invalid.map((entry) => `${entry.file} (${entry.error})`).join("; ")}</p> : null}
    </div>
  )
}
