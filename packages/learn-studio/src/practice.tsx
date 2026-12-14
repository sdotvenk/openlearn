import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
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
const examAnswerSchema = z.object({ answer: z.string().optional(), choices: z.array(z.number()).optional(), selfScore: z.number().optional(), file: z.string().optional() })
const examSessionSchema = z.object({
  id: z.string(), startedAt: z.string(), deadline: z.string(), submittedAt: z.string().optional(),
  answers: z.record(z.string(), examAnswerSchema), scans: z.array(z.string()),
  results: z.array(z.object({ partId: z.string(), attemptId: z.string().optional(), pending: z.enum(["self", "error"]).optional(), message: z.string().optional() })),
  clock: z.object({ remainingSeconds: z.number(), expired: z.boolean() }).nullable(),
})
const examSettingsSchema = z.object({ timeLimitMinutes: z.number(), wholeScan: z.boolean(), graceSeconds: z.number(), instructions: z.string().optional() })
const detailSchema = z.object({
  activity: z.object({ id: z.string(), title: z.string(), kind: z.string(), prompt: z.string(), status: z.enum(["draft", "accepted", "archived"]), starter: z.array(z.string()), parts: z.array(partSchema), cites: z.array(z.string()), exam: examSettingsSchema.optional() }).passthrough(),
  attempts: z.array(attemptSchema),
  summary: summarySchema,
  exam: examSessionSchema.optional(),
})
const needsSelfSchema = z.object({ needs: z.literal("self"), modelAnswer: z.string().optional(), file: z.string().optional(), max: z.number() })
const approvalSchema = z.object({ needsApproval: z.literal(true), command: z.array(z.string()), folder: z.string() })
const submitResultSchema = z.union([needsSelfSchema, detailSchema.extend({ attempt: attemptSchema })])

type Summary = z.infer<typeof summarySchema>
type Detail = z.infer<typeof detailSchema>
type Part = z.infer<typeof partSchema>
type Attempt = z.infer<typeof attemptSchema>
type ExamAnswer = z.infer<typeof examAnswerSchema>
type ExamSettings = z.infer<typeof examSettingsSchema>

function MathText(props: { text: string; className?: string }) {
  const node = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!node.current) return
    node.current.textContent = props.text
    renderMath(node.current, { dollars: true })
  }, [props.text])
  return <div ref={node} className={props.className ?? "prose-text"} />
}

function MathPreview({ text }: { text: string }) {
  if (!/\\\(|\\\[|\$/.test(text)) return null
  return <div className="math-preview" aria-label="How your math reads"><MathText text={text} /></div>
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

function PartView({ activityId, part, last, initialAnswer, onResult, onReload }: { activityId: string; part: Part; last?: Attempt; initialAnswer?: string; onResult: (detail: Detail) => void; onReload: () => void }) {
  const [answer, setAnswer] = useState(initialAnswer ?? "")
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
      {check.kind === "short" || check.kind === "rubric" ? <><textarea aria-label="Your answer" rows={check.kind === "rubric" ? 8 : 2} value={answer} onChange={(event) => setAnswer(event.target.value)} /><MathPreview text={answer} /></> : null}
      {check.kind === "rubric" || (check.kind === "upload" && check.criteria.length) ? <RubricDetails criteria={check.criteria} /> : null}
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

function RubricDetails({ criteria }: { criteria: z.infer<typeof criterionSchema>[] }) {
  return <details className="rubric"><summary>Rubric</summary><ul>{criteria.map((criterion) => <li key={criterion.name}><strong>{criterion.name}</strong>: {criterion.levels.map((level) => `${level.points} ${level.description}`).join(" · ")}</li>)}</ul></details>
}

function clockText(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, "0")
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`
}

function partPoints(part: Part): string {
  const check = part.check
  if (check.kind === "rubric" || check.kind === "upload") {
    const total = check.criteria.reduce((sum, criterion) => sum + Math.max(0, ...criterion.levels.map((level) => level.points)), 0)
    return total ? `${total} pts` : ""
  }
  if (check.kind === "self") return `${check.max} pts`
  return ""
}

const LETTERS = "ABCDEFGHIJKLMNOPQRST"

function ExamPaper({ title, activity }: { title: string; activity: Detail["activity"] & { exam: ExamSettings } }) {
  return createPortal(
    <section className="print-exam" aria-hidden="true">
      <div className="paper-head">
        <h1>{title}</h1>
        <p>Time allowed: {activity.exam.timeLimitMinutes} minutes · {activity.parts.length} questions</p>
        <p className="paper-name">Name ______________________________ Date ______________</p>
      </div>
      {activity.exam.instructions ? <MathText text={activity.exam.instructions} /> : null}
      {activity.prompt ? <MathText text={activity.prompt} /> : null}
      {activity.exam.wholeScan ? <p className="paper-note">Write each question number beside its answer, then scan or photograph every page and upload it as one file.</p> : null}
      <ol className="paper-parts">
        {activity.parts.map((part) => {
          const check = part.check
          return (
            <li key={part.id}>
              <div className="paper-q"><MathText text={part.prompt} />{partPoints(part) ? <span className="paper-points">[{partPoints(part)}]</span> : null}</div>
              {check.kind === "choice" ? <ol className="paper-choices">{check.choices.map((choice, index) => <li key={index}><span className="paper-box">{LETTERS[index]}</span><MathText text={choice} className="inline-text" /></li>)}</ol> : null}
              {check.kind === "numeric" || check.kind === "expression" || check.kind === "short" ? <div className="paper-line">Answer: </div> : null}
              {check.kind === "rubric" || check.kind === "upload" ? <div className="paper-space" /> : null}
              {check.kind === "self" ? <p className="paper-note">Score yourself from 0 to {check.max}.</p> : null}
              {check.kind === "tests" ? <p className="paper-note">Done on the computer: {check.command.join(" ")}</p> : null}
            </li>
          )
        })}
      </ol>
    </section>,
    document.body,
  )
}

function ExamPartInput({ activityId, part, value, wholeScan, onChange, onUploaded }: { activityId: string; part: Part; value: ExamAnswer; wholeScan: boolean; onChange: (next: ExamAnswer, now?: boolean) => void; onUploaded: (detail: Detail) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const check = part.check
  const choices = value.choices ?? []
  const upload = (file: File) => {
    setBusy(true)
    setError(null)
    apiUploadFile(`/activities/${activityId}/exam/upload?part=${encodeURIComponent(part.id)}`, file).then((result) => onUploaded(detailSchema.parse(result)), (cause: unknown) => setError(message(cause))).finally(() => setBusy(false))
  }
  return (
    <li className="part">
      <div className="exam-q"><MathText text={part.prompt} />{partPoints(part) ? <span className="hint">{partPoints(part)}</span> : null}</div>
      {check.kind === "choice" ? (
        <div className="choices">
          {check.choices.map((choice, index) => (
            <label key={index} className={choices.includes(index) ? "choice picked" : "choice"}>
              <input type={check.multiple ? "checkbox" : "radio"} name={`exam-${activityId}-${part.id}`} checked={choices.includes(index)} onChange={() => onChange({ choices: check.multiple ? (choices.includes(index) ? choices.filter((entry) => entry !== index) : [...choices, index]) : [index] }, true)} />
              <MathText text={choice} className="inline-text" />
            </label>
          ))}
        </div>
      ) : null}
      {check.kind === "numeric" || check.kind === "expression" ? (
        <div className="row">
          <input aria-label={`Answer to ${part.id}`} value={value.answer ?? ""} onChange={(event) => onChange({ answer: event.target.value })} placeholder={check.kind === "expression" ? `An expression in ${check.variables.join(", ")}` : "A number"} />
          {check.kind === "numeric" && check.unit ? <span>{check.unit}</span> : null}
        </div>
      ) : null}
      {check.kind === "short" || check.kind === "rubric" ? <><textarea aria-label={`Answer to ${part.id}`} rows={check.kind === "rubric" ? 6 : 2} value={value.answer ?? ""} onChange={(event) => onChange({ answer: event.target.value })} placeholder={check.kind === "rubric" ? "Type here, or answer on paper and upload it. Write math as \( x^2 \) or $x^2$." : ""} /><MathPreview text={value.answer ?? ""} /></> : null}
      {check.kind === "self" ? (
        <div className="scale" role="group" aria-label="Your score">
          {Array.from({ length: check.max + 1 }, (_, score) => <button key={score} type="button" className={value.selfScore === score ? "picked" : ""} aria-pressed={value.selfScore === score} onClick={() => onChange({ selfScore: score }, true)}>{check.labels?.[score] ?? score}</button>)}
        </div>
      ) : null}
      {check.kind === "tests" ? <p className="hint">Work in <code>{check.folder}</code>. The tests run after you submit.</p> : null}
      {check.kind === "rubric" || (check.kind === "upload" && check.criteria.length) ? <RubricDetails criteria={check.criteria} /> : null}
      {check.kind === "rubric" || check.kind === "upload" ? (
        <div className="row">
          <label className="file-button">{value.file ? "Replace upload" : "Upload this answer"}<input type="file" accept="image/*,application/pdf,.txt,.md,.tex" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) upload(file); event.target.value = "" }} /></label>
          {value.file ? <span className="hint">Uploaded {value.file.split("/").at(-1)}</span> : wholeScan ? <span className="hint">Or include it in the whole-exam scan below.</span> : null}
          {busy ? <span className="hint">Uploading…</span> : null}
        </div>
      ) : null}
      {error ? <p className="voice-error" role="alert">{error}</p> : null}
    </li>
  )
}

function ExamView({ detail, onDetail, onReload }: { detail: Detail & { activity: { exam: ExamSettings } }; onDetail: (detail: Detail) => void; onReload: () => void }) {
  const { activity } = detail
  const session = detail.exam
  const open = session && !session.submittedAt ? session : undefined
  const [answers, setAnswers] = useState<Record<string, ExamAnswer>>(open?.answers ?? {})
  const [endsAt, setEndsAt] = useState<number | null>(open?.clock ? Date.now() + open.clock.remainingSeconds * 1000 : null)
  const [now, setNow] = useState(Date.now())
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const timers = useRef(new Map<string, number>())
  const pending = useRef(new Map<string, ExamAnswer>())
  const submitting = useRef(false)
  const sessionId = open?.id

  useEffect(() => {
    setAnswers(open?.answers ?? {})
    setEndsAt(open?.clock ? Date.now() + open.clock.remainingSeconds * 1000 : null)
    submitting.current = false
  }, [sessionId])

  useEffect(() => {
    if (endsAt === null) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [endsAt])

  const save = (partId: string) => {
    const body = pending.current.get(partId)
    pending.current.delete(partId)
    timers.current.delete(partId)
    if (!body) return Promise.resolve()
    return api(`/activities/${activity.id}/exam/answers/${encodeURIComponent(partId)}`, { method: "PUT", body }).then(() => setSaved(new Date().toLocaleTimeString()), (cause: unknown) => setError(message(cause)))
  }

  const change = (partId: string, next: ExamAnswer, immediate = false) => {
    const merged = { ...answers[partId], ...next }
    setAnswers({ ...answers, [partId]: merged })
    const { file: _file, ...body } = merged
    pending.current.set(partId, body)
    const existing = timers.current.get(partId)
    if (existing !== undefined) window.clearTimeout(existing)
    if (immediate) void save(partId)
    else timers.current.set(partId, window.setTimeout(() => void save(partId), 700))
  }

  const submit = () => {
    if (submitting.current) return
    submitting.current = true
    setConfirming(false)
    setBusy("Grading your exam…")
    setError(null)
    for (const timer of timers.current.values()) window.clearTimeout(timer)
    Promise.all([...pending.current.keys()].map(save)).then(() => apiParsed(detailSchema, `/activities/${activity.id}/exam/submit`, { body: {} })).then((next) => {
      setEndsAt(null)
      onDetail(next)
    }, (cause: unknown) => {
      submitting.current = false
      setError(message(cause))
    }).finally(() => setBusy(null))
  }

  const remaining = endsAt === null ? null : (endsAt - now) / 1000
  useEffect(() => {
    if (open && remaining !== null && remaining <= 0) submit()
  }, [open, remaining !== null && remaining <= 0])

  const start = () => {
    setBusy("Starting…")
    setError(null)
    apiParsed(detailSchema, `/activities/${activity.id}/exam/start`, { body: {} }).then(onDetail, (cause: unknown) => setError(message(cause))).finally(() => setBusy(null))
  }

  const uploadScan = (file: File) => {
    setBusy("Uploading the scan…")
    setError(null)
    apiUploadFile(`/activities/${activity.id}/exam/upload`, file).then((result) => onDetail(detailSchema.parse(result)), (cause: unknown) => setError(message(cause))).finally(() => setBusy(null))
  }

  const regrade = () => {
    setBusy("Grading again…")
    setError(null)
    apiParsed(detailSchema, `/activities/${activity.id}/exam/regrade`, { body: {} }).then(onDetail, (cause: unknown) => setError(message(cause))).finally(() => setBusy(null))
  }

  const paper = <ExamPaper title={activity.title} activity={activity} />
  const kinds = [...new Set(activity.parts.map((part) => part.check.kind))]
  const kindNames: Record<string, string> = { choice: "multiple choice", numeric: "numeric", short: "short answer", expression: "expressions", tests: "code with tests", rubric: "written answers", self: "self-scored", upload: "uploaded work" }

  if (open) {
    const low = remaining !== null && remaining <= 300
    return (
      <div className="exam">
        <div className={low ? "exam-bar low" : "exam-bar"} role="timer" aria-live={low ? "polite" : "off"}>
          <strong className="exam-clock">{remaining === null ? "" : clockText(remaining)}</strong>
          <span className="hint">left · {activity.parts.length} questions{saved ? ` · saved ${saved}` : ""}</span>
          <span className="activity-actions">
            {confirming ? <><span>Submit now?</span><button type="button" className="primary" onClick={submit}>Submit exam</button><button type="button" onClick={() => setConfirming(false)}>Keep working</button></> : <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>Submit…</button>}
          </span>
        </div>
        {busy ? <p className="status">{busy}</p> : null}
        {error ? <p className="voice-error" role="alert">{error}</p> : null}
        {activity.exam.instructions ? <MathText text={activity.exam.instructions} className="hint-text" /> : null}
        <ol className="parts">
          {activity.parts.map((part) => <ExamPartInput key={part.id} activityId={activity.id} part={part} value={answers[part.id] ?? {}} wholeScan={activity.exam.wholeScan} onChange={(next, immediate) => change(part.id, next, immediate)} onUploaded={(next) => { onDetail(next); setAnswers((current) => ({ ...current, [part.id]: { ...current[part.id], ...next.exam?.answers[part.id] } })) }} />)}
        </ol>
        {activity.exam.wholeScan ? (
          <section className="exam-scan">
            <h3>Whole-exam scan</h3>
            <p className="hint">Worked on paper? Upload one scan or photo set of all your pages. Number each answer so the grader can find it.</p>
            <div className="row">
              <label className="file-button">Upload scan<input type="file" accept="image/*,application/pdf" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) uploadScan(file); event.target.value = "" }} /></label>
              {open.scans.map((file) => <span key={file} className="chip">{file.split("/").at(-1)}</span>)}
            </div>
          </section>
        ) : null}
        {paper}
      </div>
    )
  }

  const attempts = new Map(detail.attempts.map((attempt) => [attempt.id, attempt]))
  const graded = session?.results.flatMap((result) => { const attempt = result.attemptId ? attempts.get(result.attemptId) : undefined; return attempt ? [attempt] : [] }) ?? []
  const total = graded.reduce((sum, attempt) => sum + attempt.score, 0)
  const max = graded.reduce((sum, attempt) => sum + attempt.max, 0)

  return (
    <div className="exam">
      {busy ? <p className="status">{busy}</p> : null}
      {error ? <p className="voice-error" role="alert">{error}</p> : null}
      {session?.submittedAt ? (
        <section className="exam-results">
          <h3>Last sitting · {new Date(session.submittedAt).toLocaleString()}</h3>
          <p><strong>{total} / {max}</strong>{session.results.some((result) => result.pending) ? <span className="hint"> so far · {session.results.filter((result) => result.pending).length} questions still need you</span> : null}</p>
          {session.results.some((result) => result.pending === "error") ? <div className="row"><button type="button" disabled={Boolean(busy)} onClick={regrade}>Grade again</button><span className="hint">Written answers need a model to grade them.</span></div> : null}
          <ol className="parts">
            {activity.parts.map((part) => {
              const result = session.results.find((entry) => entry.partId === part.id)
              const attempt = result?.attemptId ? attempts.get(result.attemptId) : undefined
              const later = detail.attempts.filter((entry) => entry.partId === part.id && entry.at > (session.submittedAt ?? "")).at(-1)
              const shown = later ?? attempt
              if (result?.pending === "self" && !later) return <PartView key={part.id} activityId={activity.id} part={part} initialAnswer={session.answers[part.id]?.answer} onResult={onDetail} onReload={onReload} />
              return (
                <li key={part.id} className="part">
                  <MathText text={part.prompt} />
                  {session.answers[part.id]?.answer ? <MathText text={session.answers[part.id]?.answer ?? ""} className="model-answer" /> : null}
                  {shown ? <Result attempt={shown} activityId={activity.id} onChanged={onReload} /> : <p className="voice-error">{result?.message ?? "Not graded."}</p>}
                  {part.explanation && shown ? <MathText text={part.explanation} className="hint-text" /> : null}
                </li>
              )
            })}
          </ol>
        </section>
      ) : null}
      <section className="exam-start">
        <h3>{session?.submittedAt ? "Sit it again" : "Before you start"}</h3>
        <p>{activity.exam.timeLimitMinutes} minutes · {activity.parts.length} questions · {kinds.map((kind) => kindNames[kind] ?? kind).join(", ")}</p>
        {activity.exam.instructions ? <MathText text={activity.exam.instructions} /> : null}
        <p className="hint">Answers save as you go. When time runs out the exam submits itself. {activity.exam.wholeScan ? "You can answer on paper and upload a scan of the whole exam, or upload per question." : "Written answers can be typed or uploaded per question."}</p>
        <div className="row">
          <button type="button" className="primary" disabled={activity.status !== "accepted" || Boolean(busy)} onClick={start}>Start the timer</button>
          <button type="button" onClick={() => window.print()}>Print paper copy</button>
          {activity.status !== "accepted" ? <span className="hint">Accept this exam to sit it.</span> : null}
        </div>
      </section>
      {paper}
    </div>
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
        {activity.exam ? <span className="chip">timed · {activity.exam.timeLimitMinutes} min</span> : null}
        {activity.status === "draft" ? <span className="chip draft">Proposed</span> : null}
        <span className="hint">{summary.partsTried}/{summary.parts} parts tried{summary.lastScore !== undefined ? ` · last ${percent(summary.lastScore)}` : ""}{summary.nextDue ? ` · next ${new Date(summary.nextDue).toLocaleDateString()}` : ""}</span>
        <span className="activity-actions">
          {activity.status === "draft" ? <button type="button" className="primary" onClick={() => setStatus("accepted")}>Accept</button> : null}
          {activity.status !== "archived" ? <button type="button" onClick={() => { setStatus("archived"); onBack() }}>{activity.status === "draft" ? "Remove" : "Archive"}</button> : <button type="button" onClick={() => setStatus("accepted")}>Restore</button>}
        </span>
      </div>
      {activity.prompt && !(activity.exam && detail.exam && !detail.exam.submittedAt) ? <MathText text={activity.prompt} /> : null}
      {activity.starter.length ? <p className="hint">Starter files: {activity.starter.map((file) => <code key={file}>{file} </code>)}</p> : null}
      {activity.status === "archived" ? null : activity.exam ? (
        <ExamView detail={{ ...detail, activity: { ...activity, exam: activity.exam } }} onDetail={(next) => { setDetail(next); onChanged() }} onReload={() => void load()} />
      ) : (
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
