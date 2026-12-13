import { useState } from "react"
import type { QuizQuestion, QuizSpec } from "../spec.js"

type Outcome = "right" | "wrong"
type Answer = { response: string; outcome?: Outcome; revealed: boolean }

const LETTERS = "ABCDEF"

function check(question: QuizQuestion, response: string): Outcome | undefined {
  if (question.kind === "choice") return Number(response) === question.answer ? "right" : "wrong"
  if (question.kind === "numeric") {
    const value = Number.parseFloat(response.replace(/,/g, ""))
    if (!Number.isFinite(value) || question.answer === undefined) return "wrong"
    return Math.abs(value - question.answer) <= question.tolerance + 1e-9 * Math.max(1, Math.abs(question.answer)) ? "right" : "wrong"
  }
  return undefined
}

function rightAnswer(question: QuizQuestion): string {
  if (question.kind === "choice") return `${LETTERS[question.answer ?? 0]}. ${question.choices[question.answer ?? 0]}`
  if (question.kind === "numeric") return `${question.answer}${question.unit ? ` ${question.unit}` : ""}${question.tolerance ? ` (within ${question.tolerance})` : ""}`
  return question.modelAnswer ?? ""
}

function studentAnswer(question: QuizQuestion, response: string): string {
  if (question.kind === "choice") return response === "" ? "no answer" : `${LETTERS[Number(response)]}. ${question.choices[Number(response)]}`
  return response.trim() || "no answer"
}

export function quizResultsText(spec: QuizSpec, answers: Answer[]): string {
  const right = answers.filter((answer) => answer.outcome === "right").length
  const missed = spec.questions.flatMap((question, index) => {
    const answer = answers[index]
    if (answer?.outcome !== "wrong") return []
    return [`- Q${index + 1}${question.topic ? ` (${question.topic})` : ""}: I answered ${studentAnswer(question, answer.response)}; the answer is ${rightAnswer(question)}`]
  })
  return [
    `My results on the practice quiz "${spec.title}": ${right} of ${spec.questions.length} right.`,
    ...(missed.length ? ["Questions I missed:", ...missed] : ["I got every question right."]),
    "Please update my tutor progress and tell me what to practise next.",
  ].join("\n")
}

function QuestionCard(props: { question: QuizQuestion; index: number; answer: Answer; onChange: (answer: Answer) => void }) {
  const { question, index, answer, onChange } = props
  const locked = answer.outcome !== undefined
  const submit = () => onChange({ ...answer, outcome: check(question, answer.response), revealed: true })
  return (
    <li className={`question${answer.outcome ? ` ${answer.outcome}` : ""}`}>
      <h2><small>Question {index + 1}{question.topic ? ` · ${question.topic}` : ""}</small></h2>
      <p className="prompt">{question.prompt}</p>
      {question.kind === "choice" ? (
        <div className="choices" role="radiogroup" aria-label={`Question ${index + 1} choices`}>
          {question.choices.map((choice, option) => {
            const picked = answer.response === String(option)
            const correct = locked && option === question.answer
            return (
              <label key={option} className={`choice${picked ? " picked" : ""}${correct ? " correct" : ""}`}>
                <input type="radio" name={`q${index}`} disabled={locked} checked={picked} onChange={() => onChange({ ...answer, response: String(option) })} />
                <span className="letter">{LETTERS[option]}</span>
                <span>{choice}</span>
              </label>
            )
          })}
        </div>
      ) : question.kind === "numeric" ? (
        <div className="numeric">
          <input type="text" inputMode="decimal" aria-label={`Question ${index + 1} answer`} value={answer.response} disabled={locked}
            onChange={(event) => onChange({ ...answer, response: event.target.value })}
            onKeyDown={(event) => { if (event.key === "Enter" && answer.response.trim()) submit() }} />
          {question.unit ? <span>{question.unit}</span> : null}
        </div>
      ) : (
        <textarea aria-label={`Question ${index + 1} answer`} rows={3} value={answer.response} disabled={answer.revealed}
          onChange={(event) => onChange({ ...answer, response: event.target.value })} />
      )}
      {question.kind === "short" ? (
        answer.revealed ? (
          <div className="feedback">
            <p><strong>Model answer:</strong> {question.modelAnswer}</p>
            {answer.outcome ? null : (
              <div className="controls">
                <span className="ask">Did your answer cover it?</span>
                <button type="button" onClick={() => onChange({ ...answer, outcome: "right" })}>Yes</button>
                <button type="button" onClick={() => onChange({ ...answer, outcome: "wrong" })}>Not yet</button>
              </div>
            )}
          </div>
        ) : (
          <div className="controls"><button type="button" className="primary" onClick={() => onChange({ ...answer, revealed: true })}>Show model answer</button></div>
        )
      ) : locked ? null : (
        <div className="controls"><button type="button" className="primary" disabled={!answer.response.trim()} onClick={submit}>Check</button></div>
      )}
      {answer.outcome ? (
        <div className="feedback">
          <p className="verdict">{answer.outcome === "right" ? "Right." : `Not quite. The answer is ${rightAnswer(question)}.`}</p>
          <p>{question.explanation}</p>
          {question.citation ? <p className="cite">Source: {question.citation}</p> : null}
        </div>
      ) : null}
    </li>
  )
}

export function QuizView({ spec, onSendResults }: { spec: QuizSpec; onSendResults?: (text: string) => Promise<void> }) {
  const [answers, setAnswers] = useState<Answer[]>(() => spec.questions.map(() => ({ response: "", revealed: false })))
  const [sent, setSent] = useState<"idle" | "sending" | "sent" | "failed">("idle")
  const done = answers.filter((answer) => answer.outcome !== undefined).length
  const right = answers.filter((answer) => answer.outcome === "right").length
  const finished = done === spec.questions.length
  const send = async () => {
    if (!onSendResults) return
    setSent("sending")
    try {
      await onSendResults(quizResultsText(spec, answers))
      setSent("sent")
    } catch {
      setSent("failed")
    }
  }
  return (
    <section className="quiz">
      <h1>{spec.title}</h1>
      {spec.instructions ? <p className="caption">{spec.instructions}</p> : null}
      <p className="summary" role="status"><strong>{right}/{spec.questions.length}</strong> right · {done} answered</p>
      <ol>
        {spec.questions.map((question, index) => (
          <QuestionCard key={index} question={question} index={index} answer={answers[index] ?? { response: "", revealed: false }}
            onChange={(next) => setAnswers((previous) => previous.map((answer, position) => (position === index ? next : answer)))} />
        ))}
      </ol>
      {finished && onSendResults ? (
        <div className="controls">
          <button type="button" className="primary" disabled={sent === "sending" || sent === "sent"} onClick={() => void send()}>
            {sent === "sent" ? "Results sent" : "Send results to my tutor"}
          </button>
          {sent === "failed" ? <span>Could not send. Try again.</span> : null}
        </div>
      ) : null}
    </section>
  )
}
