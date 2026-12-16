import { createContext, useContext, useEffect, useState } from "react"
import { apiDownload } from "./api.js"
import { Icon, type IconName } from "./icons.js"

/** Things the agent made: media lessons, flashcard decks and files it rendered under artifacts/. */
export type ArtifactRef = { kind: "media" | "deck" | "file"; target: string }

export function parseArtifactRef(ref: string): ArtifactRef | null {
  const match = /^(media|deck|file):(.+)$/.exec(ref)
  if (!match) return null
  const kind = match[1]
  return kind === "media" || kind === "deck" || kind === "file" ? { kind, target: match[2] ?? "" } : null
}

export type FileKind = "video" | "audio" | "image" | "document" | "other"

export function fileKind(path: string): FileKind {
  if (/\.(mp4|webm|mov|m4v)$/i.test(path)) return "video"
  if (/\.(mp3|wav|ogg|m4a|flac|opus)$/i.test(path)) return "audio"
  if (/\.(png|jpe?g|gif|webp)$/i.test(path)) return "image"
  if (/\.(pdf|md|txt)$/i.test(path)) return "document"
  return "other"
}

export function artifactIcon(kind: string, type?: string): IconName {
  if (kind === "app") return "apps"
  if (kind === "media") return "media"
  if (kind === "deck") return "deck"
  if (kind === "canvas") return "canvas"
  if (type === "video" || type === "audio") return "play"
  return "file"
}

export type ArtifactOpener = { openMedia: (id: string) => void; openDeck: (id: string) => void; openFile: (path: string) => void }
export const ArtifactOpenContext = createContext<ArtifactOpener>({ openMedia: () => undefined, openDeck: () => undefined, openFile: () => undefined })

const urls = new Map<string, Promise<string>>()

export function artifactFileUrl(path: string): Promise<string> {
  let pending = urls.get(path)
  if (!pending) {
    pending = apiDownload(`/artifacts/file?path=${encodeURIComponent(path)}`).then((file) => URL.createObjectURL(file.blob))
    pending.catch(() => urls.delete(path))
    urls.set(path, pending)
  }
  return pending
}

export function ArtifactFile(props: { path: string; controls?: boolean }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    artifactFileUrl(props.path).then((value) => { if (live) setUrl(value) }, (cause: unknown) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)) })
    return () => { live = false }
  }, [props.path])
  const kind = fileKind(props.path)
  if (error) return <p className="status pad">{error}</p>
  if (!url) return <p className="status pad">Loading…</p>
  if (kind === "video") return <video className="artifact-media" src={url} controls={props.controls !== false} preload="metadata" />
  if (kind === "audio") return <audio className="artifact-audio" src={url} controls />
  if (kind === "image") return <img className="artifact-media" src={url} alt={props.path.split("/").pop() ?? ""} />
  return <a className="artifact-link" href={url} download={props.path.split("/").pop()}>{props.path.split("/").pop()}</a>
}

function pretty(target: string): string {
  const name = target.split("/").pop() ?? target
  return name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").replace(/^./, (letter) => letter.toUpperCase())
}

/** How an artifact looks on the canvas. */
export function ArtifactBody(props: { refId: string }) {
  const open = useContext(ArtifactOpenContext)
  const ref = parseArtifactRef(props.refId)
  if (!ref) return null
  if (ref.kind === "file" && fileKind(ref.target) !== "other" && fileKind(ref.target) !== "document") return <div className="artifact-object"><ArtifactFile path={ref.target} /></div>
  const icon: IconName = ref.kind === "media" ? "media" : ref.kind === "deck" ? "deck" : "file"
  const go = () => ref.kind === "media" ? open.openMedia(ref.target) : ref.kind === "deck" ? open.openDeck(ref.target) : open.openFile(ref.target)
  return (
    <button type="button" className="artifact-object card-like" onClick={(event) => { event.stopPropagation(); go() }}>
      <span className="artifact-glyph"><Icon name={icon} /></span>
      <strong>{pretty(ref.target)}</strong>
    </button>
  )
}

export function ArtifactViewer(props: { path: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") props.onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  return (
    <div className="theme-scrim" role="presentation" onClick={props.onClose}>
      <section className="sheet artifact-viewer" role="dialog" aria-label={pretty(props.path)} onClick={(event) => event.stopPropagation()}>
        <div className="app-popup-head">
          <span className="artifact-glyph"><Icon name={artifactIcon("file", fileKind(props.path))} /></span>
          <h2>{pretty(props.path)}</h2>
          <span className="push" />
          <button type="button" className="icon-only" aria-label="Close" onClick={props.onClose}><Icon name="close" /></button>
        </div>
        <div className="artifact-viewer-body"><ArtifactFile path={props.path} /></div>
      </section>
    </div>
  )
}
