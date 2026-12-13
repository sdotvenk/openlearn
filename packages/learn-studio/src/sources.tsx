import { useEffect, useState } from "react"
import { z } from "zod"
import { apiDownload, apiParsed, apiUpload } from "./api.js"

const resultSchema = z.object({ at: z.string(), ok: z.boolean(), added: z.number(), updated: z.number(), skipped: z.number(), notes: z.array(z.string()) })
const sourcesSchema = z.object({
  folders: z.array(z.object({ id: z.string(), label: z.string(), path: z.string(), last: resultSchema.optional() })),
  canvas: z.object({ baseUrl: z.string(), courseId: z.string(), last: resultSchema.optional() }).nullable(),
  onenote: z.object({ notebook: z.string().nullable(), signedIn: z.boolean(), pending: z.object({ userCode: z.string(), verificationUri: z.string() }).nullable(), last: resultSchema.optional() }).nullable(),
})
const syncSchema = z.object({ sources: sourcesSchema, indexed: z.object({ indexed: z.number(), files: z.number(), needsTranscription: z.number() }).nullable() })
const importSchema = z.object({ title: z.string(), added: z.number(), unchanged: z.number(), keptYours: z.array(z.string()), sideBySide: z.array(z.string()), cards: z.number(), rejected: z.array(z.string()) })
const pollSchema = z.object({ state: z.string(), sources: sourcesSchema })
type Sources = z.infer<typeof sourcesSchema>
type Result = z.infer<typeof resultSchema>

function Last({ result }: { result?: Result }) {
  if (!result) return <span className="hint">Not synced yet.</span>
  const when = new Date(result.at).toLocaleString()
  if (!result.ok) return <span className="voice-error">Last sync failed ({when}): {result.notes.join(" ")}</span>
  return <span className="hint">Synced {when}: {result.added} new, {result.updated} updated{result.skipped ? `, ${result.skipped} skipped` : ""}.{result.notes.length ? ` ${result.notes.join(" ")}` : ""}</span>
}

export function SourcesView() {
  const [sources, setSources] = useState<Sources | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [synced, setSynced] = useState<string | null>(null)
  const [folder, setFolder] = useState({ path: "", label: "" })
  const [canvas, setCanvas] = useState({ baseUrl: "", courseId: "", token: "" })
  const [onenote, setOnenote] = useState({ clientId: "", notebook: "" })
  const [pack, setPack] = useState({ materials: false, notes: false })
  const [packNote, setPackNote] = useState<string | null>(null)

  const exportPack = () => {
    setBusy(true)
    setError(null)
    apiDownload(`/pack?materials=${pack.materials ? 1 : 0}&notes=${pack.notes ? 1 : 0}`).then(({ blob, fileName }) => {
      const link = document.createElement("a")
      link.href = URL.createObjectURL(blob)
      link.download = fileName
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
      setPackNote(`Saved ${fileName} (${Math.max(1, Math.round(blob.size / 1024))} KB).`)
    }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false))
  }
  const importPack = (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    apiUpload(importSchema, "/pack", file).then((report) => {
      const parts = [`${report.added} files added`, report.cards ? `${report.cards} flashcards` : "", report.unchanged ? `${report.unchanged} already here` : "", report.keptYours.length ? `kept your version of ${report.keptYours.length}` : "", report.sideBySide.length ? `${report.sideBySide.length} saved side by side as .imported` : "", report.rejected.length ? `${report.rejected.length} unsafe entries ignored` : ""].filter(Boolean)
      setPackNote(`Imported "${report.title}": ${parts.join(", ")}.`)
    }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false))
  }

  const run = (task: Promise<Sources>) => {
    setError(null)
    setBusy(true)
    task.then(setSources, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false))
  }
  useEffect(() => { run(apiParsed(sourcesSchema, "/sources")) }, [])

  const pending = sources?.onenote?.pending
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => {
      void apiParsed(pollSchema, "/sources/onenote/poll", { body: {} }).then((result) => {
        setSources(result.sources)
        if (result.state === "expired" || result.state === "declined") setError(`The OneNote sign-in ${result.state === "declined" ? "was declined" : "expired"}. Start it again.`)
      }, () => undefined)
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [pending?.userCode])

  const syncNow = () => {
    setBusy(true)
    setError(null)
    apiParsed(syncSchema, "/sources/sync", { body: {} }).then((result) => {
      setSources(result.sources)
      setSynced(result.indexed ? `Synced and re-indexed: ${result.indexed.files} material ${result.indexed.files === 1 ? "file" : "files"} searchable${result.indexed.needsTranscription ? `, ${result.indexed.needsTranscription} photos waiting for a transcript` : ""}.` : "Synced. The materials index will update next time the tutor indexes.")
    }, (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false))
  }

  if (!sources) return <section className="media"><p className="status">{error ?? "Loading sources…"}</p></section>
  const anything = sources.folders.length > 0 || sources.canvas || sources.onenote?.signedIn
  return (
    <section className="media sources">
      <div className="sources-head">
        <h2>Sources</h2>
        <p className="hint">New and changed files are copied into materials/, so the tutor can search and cite them. Tokens stay on this computer, outside the course folder.</p>
        <button type="button" className="primary" disabled={busy || !anything} onClick={syncNow}>{busy ? "Working…" : "Sync now"}</button>
        {synced ? <p className="hint">{synced}</p> : null}
        {error ? <p className="voice-error" role="alert">{error}</p> : null}
      </div>

      <article className="source">
        <h3>Synced folders: Google Drive, OneDrive, iCloud, Dropbox</h3>
        <p className="hint">Point to the course's folder inside your Drive or OneDrive folder on this computer. Files are mirrored into materials/linked/.</p>
        <ul className="decks">
          {sources.folders.map((entry) => (
            <li key={entry.id}>
              <span><strong>{entry.label}</strong> <span className="hint">{entry.path}</span><br /><Last result={entry.last} /></span>
              <button type="button" onClick={() => run(apiParsed(sourcesSchema, `/sources/folders/${entry.id}`, { method: "DELETE" }))}>Remove</button>
            </li>
          ))}
        </ul>
        <form className="source-form" onSubmit={(event) => { event.preventDefault(); run(apiParsed(sourcesSchema, "/sources/folders", { body: { path: folder.path, ...(folder.label ? { label: folder.label } : {}) } })); setFolder({ path: "", label: "" }) }}>
          <input aria-label="Folder path" placeholder="/Users/you/Google Drive/CS 61B" value={folder.path} onChange={(event) => setFolder({ ...folder, path: event.target.value })} />
          <input aria-label="Folder label" placeholder="Label (optional)" value={folder.label} onChange={(event) => setFolder({ ...folder, label: event.target.value })} />
          <button type="submit" disabled={!folder.path || busy}>Link folder</button>
        </form>
      </article>

      <article className="source">
        <h3>Canvas</h3>
        {sources.canvas ? (
          <p><strong>Course {sources.canvas.courseId}</strong> <span className="hint">{sources.canvas.baseUrl}</span><br /><Last result={sources.canvas.last} /> <button type="button" onClick={() => run(apiParsed(sourcesSchema, "/sources/canvas", { method: "DELETE" }))}>Disconnect</button></p>
        ) : (
          <>
            <p className="hint">In Canvas, open Account, Settings, and choose New access token. The course id is the number in the course's address.</p>
            <form className="source-form" onSubmit={(event) => { event.preventDefault(); run(apiParsed(sourcesSchema, "/sources/canvas", { method: "PUT", body: canvas })); setCanvas({ ...canvas, token: "" }) }}>
              <input aria-label="Canvas address" placeholder="https://school.instructure.com" value={canvas.baseUrl} onChange={(event) => setCanvas({ ...canvas, baseUrl: event.target.value })} />
              <input aria-label="Course id" placeholder="Course id" value={canvas.courseId} onChange={(event) => setCanvas({ ...canvas, courseId: event.target.value })} />
              <input aria-label="Access token" type="password" placeholder="Access token" value={canvas.token} onChange={(event) => setCanvas({ ...canvas, token: event.target.value })} />
              <button type="submit" disabled={busy || !canvas.baseUrl || !canvas.courseId || !canvas.token}>Connect</button>
            </form>
          </>
        )}
      </article>

      <article className="source">
        <h3>OneNote</h3>
        {sources.onenote?.signedIn ? (
          <p><strong>Signed in</strong>{sources.onenote.notebook ? <span className="hint"> · notebook {sources.onenote.notebook}</span> : <span className="hint"> · all notebooks</span>}<br /><Last result={sources.onenote.last} /> <button type="button" onClick={() => run(apiParsed(sourcesSchema, "/sources/onenote", { method: "DELETE" }))}>Disconnect</button></p>
        ) : pending ? (
          <p className="device-code">Open <a href={pending.verificationUri} target="_blank" rel="noreferrer">{pending.verificationUri}</a> and enter <strong>{pending.userCode}</strong>. This page updates when you're signed in.</p>
        ) : (
          <>
            <p className="hint">OneNote needs a free Microsoft app registration: in the Azure portal, register an app for personal and work accounts, turn on "Allow public client flows", and add the Notes.Read permission. Paste its application (client) id here.</p>
            <form className="source-form" onSubmit={(event) => { event.preventDefault(); run(apiParsed(sourcesSchema, "/sources/onenote", { body: { clientId: onenote.clientId.trim(), ...(onenote.notebook ? { notebook: onenote.notebook } : {}) } })) }}>
              <input aria-label="Application (client) id" placeholder="Application (client) id" value={onenote.clientId} onChange={(event) => setOnenote({ ...onenote, clientId: event.target.value })} />
              <input aria-label="Notebook" placeholder="Notebook name (optional)" value={onenote.notebook} onChange={(event) => setOnenote({ ...onenote, notebook: event.target.value })} />
              <button type="submit" disabled={busy || !onenote.clientId}>Sign in</button>
            </form>
          </>
        )}
      </article>

      <article className="source">
        <h3>Course packs</h3>
        <p className="hint">Share this course's textbook, guides, skills, instructor profile, flashcards and lessons with a classmate, or move them to another computer. Your progress, activity and tokens are never included.</p>
        <div className="source-form">
          <label><input type="checkbox" checked={pack.materials} onChange={(event) => setPack({ ...pack, materials: event.target.checked })} /> Include materials (only ones you may share)</label>
          <label><input type="checkbox" checked={pack.notes} onChange={(event) => setPack({ ...pack, notes: event.target.checked })} /> Include my notes</label>
          <button type="button" disabled={busy} onClick={exportPack}>Export pack</button>
          <label className="file-button">Import a pack<input type="file" accept=".zip" disabled={busy} onChange={(event) => { importPack(event.target.files?.[0]); event.target.value = "" }} /></label>
        </div>
        {packNote ? <p className="hint" role="status">{packNote}</p> : null}
      </article>

      <article className="source">
        <h3>Gradescope</h3>
        <p className="hint">Gradescope has no way for other apps to read it. When work comes back, open the assignment, choose Download Graded Copy, and save it into materials/gradescope/. Then tell the tutor "I got my homework back": it turns every lost point into practice.</p>
      </article>
    </section>
  )
}
