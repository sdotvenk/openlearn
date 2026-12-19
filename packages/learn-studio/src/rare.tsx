import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react"

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const change = () => setReduced(query.matches)
    query.addEventListener("change", change)
    return () => query.removeEventListener("change", change)
  }, [])
  return reduced
}
function useSpringDraw(target: number, draw: (value: number) => void, reduced: boolean, layout: unknown) {
  const state = useRef<{ value: number; velocity: number; frame: number; layout: unknown }>({ value: target, velocity: 0, frame: 0, layout: undefined })
  const paint = useRef(draw)
  paint.current = draw
  useLayoutEffect(() => {
    const spring = state.current
    cancelAnimationFrame(spring.frame)
    if (reduced || spring.layout !== layout) {
      spring.layout = layout
      spring.value = target
      spring.velocity = 0
      paint.current(target)
      return
    }
    let last = performance.now()
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000)
      last = now
      spring.velocity += (230 * (target - spring.value) - 43 * spring.velocity) * dt
      spring.value += spring.velocity * dt
      if (Math.abs(target - spring.value) < 0.05 && Math.abs(spring.velocity) < 0.05) {
        spring.value = target
        spring.velocity = 0
        paint.current(target)
        return
      }
      paint.current(spring.value)
      spring.frame = requestAnimationFrame(step)
    }
    spring.frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(spring.frame)
  }, [target, reduced, layout])
}

type Point = { x: number; y: number }
type RailShape = { nodes: Point[]; d: string; width: number; height: number; lengths: number[]; total: number }

function railPath(nodes: Point[]): string {
  const first = nodes[0]
  if (!first) return ""
  const points: Point[] = [{ x: first.x, y: 0 }, first]
  for (let index = 1; index < nodes.length; index += 1) {
    const from = nodes[index - 1]
    const to = nodes[index]
    if (!from || !to) continue
    if (from.x !== to.x) {
      const bend = (to.y - from.y) * 0.3
      points.push({ x: from.x, y: from.y + bend }, { x: to.x, y: to.y - bend })
    }
    points.push(to)
  }
  return points.map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join(" ")
}

function lengthAtY(path: SVGPathElement, total: number, y: number): number {
  let low = 0
  let high = total
  for (let index = 0; index < 24; index += 1) {
    const middle = (low + high) / 2
    if (path.getPointAtLength(middle).y < y) low = middle
    else high = middle
  }
  return high
}
export function ReadingRail(props: { list: RefObject<HTMLElement | null>; at: number; layout: unknown }) {
  const reduced = useReducedMotion()
  const measure = useRef<SVGPathElement>(null)
  const solid = useRef<SVGPathElement>(null)
  const bead = useRef<SVGCircleElement>(null)
  const dots = useRef<(SVGCircleElement | null)[]>([])
  const [shape, setShape] = useState<RailShape | null>(null)

  useEffect(() => {
    const list = props.list.current
    if (!list) return
    const read = () => {
      const rows = [...list.querySelectorAll<HTMLElement>("[data-rail]")]
      const nodes = rows.map((row) => ({ x: 7 + Number(row.dataset.rail ?? 0) * 7, y: row.offsetTop + row.offsetHeight / 2 }))
      if (!nodes.length) { setShape(null); return }
      setShape({ nodes, d: railPath(nodes), width: Math.max(...nodes.map((node) => node.x)) + 10, height: list.scrollHeight, lengths: [], total: 0 })
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(list)
    return () => observer.disconnect()
  }, [props.list, props.layout])

  useLayoutEffect(() => {
    const path = measure.current
    if (!path || !shape || shape.total) return
    const total = path.getTotalLength()
    setShape({ ...shape, total, lengths: shape.nodes.map((node) => lengthAtY(path, total, node.y)) })
  }, [shape])

  const lengths = shape?.lengths ?? []
  const whole = Math.max(0, Math.min(lengths.length - 1, Math.floor(props.at)))
  const from = lengths[whole] ?? 0
  const to = lengths[whole + 1] ?? from
  const target = from + (to - from) * Math.max(0, Math.min(1, props.at - whole))

  useSpringDraw(target, (length) => {
    const path = measure.current
    if (!path || !shape?.total) return
    solid.current?.setAttribute("stroke-dasharray", `${length} ${shape.total + 1}`)
    const point = path.getPointAtLength(length)
    bead.current?.setAttribute("cx", String(point.x))
    bead.current?.setAttribute("cy", String(point.y))
    dots.current.forEach((dot, index) => dot?.classList.toggle("passed", (lengths[index] ?? Infinity) <= length + 0.5))
  }, reduced, shape)

  if (!shape) return null
  return (
    <svg className="reading-rail" width={shape.width} height={shape.height} aria-hidden="true">
      <path ref={measure} className="rail-ahead" d={shape.d} />
      <path ref={solid} className="rail-done" d={shape.d} strokeDasharray={`0 ${shape.total + 1}`} />
      {shape.nodes.map((node, index) => <circle key={index} ref={(element) => { dots.current[index] = element }} className="rail-dot" cx={node.x} cy={node.y} r={3} />)}
      {shape.total ? <circle ref={bead} className="rail-bead" r={4.5} /> : null}
    </svg>
  )
}

export type PillRow = { key: string; n?: string; label: string; active?: boolean; run: () => void }
export function ProgressPill(props: { n?: string; label: string; progress: number; rows: PillRow[]; tail?: PillRow }) {
  const reduced = useReducedMotion()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const closedGhost = useRef<HTMLSpanElement>(null)
  const openGhost = useRef<HTMLDivElement>(null)
  const ring = useRef<SVGCircleElement>(null)
  const [sizes, setSizes] = useState<{ closed: { width: number; height: number }; open: { width: number; height: number } } | null>(null)

  useLayoutEffect(() => {
    const read = () => {
      const closed = closedGhost.current
      const opened = openGhost.current
      if (!closed || !opened) return
      const border = 2
      const closedSize = { width: closed.offsetWidth + border, height: closed.offsetHeight }
      const room = window.innerWidth - (root.current?.getBoundingClientRect().left ?? 0) - 12
      setSizes({ closed: closedSize, open: { width: Math.min(room, Math.max(closedSize.width, opened.offsetWidth + border)), height: Math.min(opened.offsetHeight + border, Math.round(window.innerHeight * 0.6)) } })
    }
    read()
    const observer = new ResizeObserver(read)
    if (closedGhost.current) observer.observe(closedGhost.current)
    if (openGhost.current) observer.observe(openGhost.current)
    window.addEventListener("resize", read)
    return () => { observer.disconnect(); window.removeEventListener("resize", read) }
  }, [props.rows, props.tail, props.label])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false) }
    document.addEventListener("pointerdown", onPointer)
    document.addEventListener("keydown", onKey)
    root.current?.querySelector<HTMLButtonElement>(".pill-row.active, .pill-row")?.focus({ preventScroll: true })
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey) }
  }, [open])

  const circumference = 2 * Math.PI * 8
  useSpringDraw(Math.max(0, Math.min(1, props.progress)) * 100, (value) => {
    ring.current?.setAttribute("stroke-dashoffset", String(circumference * (1 - value / 100)))
  }, reduced, undefined)

  const pick = (row: PillRow) => { setOpen(false); row.run() }
  const row = (entry: PillRow) => (
    <button key={entry.key} type="button" className={entry.active ? "pill-row active" : "pill-row"} aria-current={entry.active ? "location" : undefined} onClick={() => pick(entry)}>
      {entry.n ? <span className="pill-n">{entry.n}</span> : null}<span className="pill-label">{entry.label}</span>
    </button>
  )
  const size = sizes ? (open ? sizes.open : sizes.closed) : null
  return (
    <div ref={root} className={open ? "progress-pill open" : "progress-pill"} style={sizes ? { width: sizes.closed.width, height: sizes.closed.height } : undefined}>
      <span ref={closedGhost} className="pill-face pill-ghost" aria-hidden="true"><span className="pill-ring" />{props.n ? <span className="pill-n">{props.n}</span> : null}<span className="pill-label">{props.label}</span></span>
      <div ref={openGhost} className="pill-list pill-ghost" aria-hidden="true">
        {props.rows.map((entry) => <span key={entry.key} className="pill-row">{entry.n ? <span className="pill-n">{entry.n}</span> : null}<span className="pill-label">{entry.label}</span></span>)}
        {props.tail ? <><i className="pill-rule" /><span className="pill-row"><span className="pill-label">{props.tail.label}</span></span></> : null}
      </div>
      <div className="pill-surface" style={size ? { width: size.width, height: size.height, borderRadius: open ? 18 : size.height / 2 } : undefined}>
        <button type="button" className="pill-face" aria-haspopup="menu" aria-expanded={open} tabIndex={open ? -1 : 0} onClick={() => setOpen(true)}>
          <svg className="pill-ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" className="ring-track" /><circle ref={ring} cx="10" cy="10" r="8" className="ring-fill" strokeDasharray={circumference} strokeDashoffset={circumference} /></svg>
          {props.n ? <span className="pill-n">{props.n}</span> : null}
          <span key={props.label} className="pill-label">{props.label}</span>
        </button>
        <div className="pill-list" role="menu" hidden={!open}>
          {props.rows.map(row)}
          {props.tail ? <><i className="pill-rule" />{row(props.tail)}</> : null}
        </div>
      </div>
    </div>
  )
}

function useElapsed(since: number, running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  return Math.max(0, Math.floor((now - since) / 1000))
}

function seconds(total: number): string {
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`
}
export function TutorStatus(props: { step?: string; since: number; writing?: boolean }) {
  const elapsed = useElapsed(props.since, true)
  const label = props.step ?? (props.writing ? "Writing" : "Thinking")
  return (
    <span className="tutor-status" role="status" aria-live="polite">
      <span className="status-mark" aria-hidden="true"><i /><i /><i /></span>
      <span key={label} className="status-label">{label}</span>
      {elapsed >= 2 ? <span className="status-time">{seconds(elapsed)}</span> : null}
    </span>
  )
}

const PLAY = "M9.8 7 L17.7 12 L9.8 17 Z"
const PAUSE = "M8.4 5.9 L10.4 5.9 L10.4 18.1 L8.4 18.1 Z M13.6 5.9 L15.6 5.9 L15.6 18.1 L13.6 18.1 Z"
const REPLAY = "M17.44 6.56 A7.7 7.7 0 1 1 10.66 4.42 L10.32 2.45 L14.86 4.59 L11.32 8.16 L10.91 5.8 A6.3 6.3 0 1 0 16.45 7.55 Z"
export function StepTrack(props: { count: number; value: number; fill: number; playing: boolean; onToggle: () => void; onSeek?: (index: number) => void; labels?: string[]; label: string }) {
  const finished = props.value >= props.count - 1 && props.fill >= 1 && !props.playing
  const icon = props.playing ? "pause" : finished ? "replay" : "play"
  return (
    <div className="step-track" role="group" aria-label={props.label}>
      <button type="button" className={`step-control ${icon}`} aria-label={icon === "pause" ? "Pause" : icon === "replay" ? "Replay" : "Play"} onClick={props.onToggle}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path className="icon-play" d={PLAY} />
          <path className="icon-pause" d={PAUSE} />
          <path className="icon-replay" d={REPLAY} />
        </svg>
      </button>
      <span className="step-dots">
        {Array.from({ length: props.count }, (_, index) => {
          const state = index < props.value ? "done" : index === props.value ? "active" : "next"
          const name = props.labels?.[index] ?? `Step ${index + 1}`
          return (
            <button key={index} type="button" className={`step-dot ${state}`} aria-label={name} title={name} aria-current={index === props.value ? "step" : undefined} disabled={!props.onSeek} onClick={() => props.onSeek?.(index)}>
              <i style={index === props.value ? { transform: `scaleX(${Math.max(0, Math.min(1, props.fill))})` } : undefined} />
            </button>
          )
        })}
      </span>
    </div>
  )
}

const ORB_VERTEX = "attribute vec2 a_pos; void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }"
const ORB_FRAGMENT = `
precision mediump float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec3 u_light;
uniform vec3 u_dark;
uniform vec3 u_glint;
uniform float u_glow;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0; float a = 0.6; for (int i = 0; i < 3; i++) { v += a * noise(p); p *= 2.0; a *= 0.5; } return v; }
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float t = u_time * 0.22;
  vec2 drift = vec2(sin(t) + 0.6 * sin(t * 1.7 + 1.3), cos(t * 0.8) + 0.6 * cos(t * 1.3 + 2.1));
  vec2 p = vec2(uv.x * 1.8, uv.y) + drift * 0.7;
  vec2 q = vec2(fbm(p + drift), fbm(p + vec2(3.2, 1.5) - drift));
  float f = fbm(p + 1.2 * q);
  float shade = clamp(1.0 - uv.y + (f - 0.5) * 0.8 * smoothstep(0.0, 0.3, uv.y), 0.0, 1.0);
  vec3 col = mix(u_light, mix(u_light, u_dark, 0.55), smoothstep(0.28, 0.52, shade));
  col = mix(col, u_dark, smoothstep(0.58, 0.88, shade));
  col = mix(col, u_glint, u_glow * smoothstep(0.55, 0.95, f) * 0.6);
  float edge = smoothstep(0.5, 0.49, distance(uv, vec2(0.5)));
  gl_FragColor = vec4(col * edge, edge);
}`

function cssColor(element: Element, name: string, fallback: string): [number, number, number] {
  const probe = document.createElement("span")
  probe.style.color = `var(${name}, ${fallback})`
  element.appendChild(probe)
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(probe).color)
  probe.remove()
  return match ? [Number(match[1]) / 255, Number(match[2]) / 255, Number(match[3]) / 255] : [0.5, 0.5, 0.5]
}
export function ChalkOrb(props: { lively: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const reduced = useReducedMotion()
  const lively = useRef(props.lively)
  lively.current = props.lively
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const element = canvas.current
    const gl = element?.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true })
    if (!element || !gl) { setFailed(true); return }
    const shader = (type: number, source: string) => {
      const made = gl.createShader(type)
      if (!made) return null
      gl.shaderSource(made, source)
      gl.compileShader(made)
      return gl.getShaderParameter(made, gl.COMPILE_STATUS) ? made : null
    }
    const program = gl.createProgram()
    const vertex = shader(gl.VERTEX_SHADER, ORB_VERTEX)
    const fragment = shader(gl.FRAGMENT_SHADER, ORB_FRAGMENT)
    if (!program || !vertex || !fragment) { setFailed(true); return }
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { setFailed(true); return }
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
    const position = gl.getAttribLocation(program, "a_pos")
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    const uniform = (name: string) => gl.getUniformLocation(program, name)
    const colors = () => {
      gl.uniform3fv(uniform("u_light"), cssColor(element, "--chalk", "#F5F1E6"))
      gl.uniform3fv(uniform("u_dark"), cssColor(element, "--board", "#1F3A35"))
      gl.uniform3fv(uniform("u_glint"), cssColor(element, "--hl", "#F0A23A"))
    }
    colors()
    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      element.width = Math.round(element.clientWidth * ratio)
      element.height = Math.round(element.clientHeight * ratio)
      gl.viewport(0, 0, element.width, element.height)
      gl.uniform2f(uniform("u_resolution"), element.width, element.height)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    const themeWatch = new MutationObserver(colors)
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-theme"] })
    let clock = 0
    let glow = 0
    let last = performance.now()
    let frame = 0
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const want = lively.current ? 1 : 0
      glow += (want - glow) * Math.min(1, dt * 3)
      clock += dt * (1 + glow * 2.2)
      gl.uniform1f(uniform("u_time"), clock + 4)
      gl.uniform1f(uniform("u_glow"), glow)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      if (!reduced) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); observer.disconnect(); themeWatch.disconnect() }
  }, [reduced])

  if (failed) return null
  return <canvas ref={canvas} className={props.className ?? "chalk-orb"} aria-hidden="true" />
}
export function useHoldToCharge(levels: number, send: (level: number) => void, enabled: boolean) {
  const [charge, setCharge] = useState<{ level: number; fill: number } | null>(null)
  const state = useRef<{ start: number; frame: number; level: number } | null>(null)
  const STEP_MS = 650
  const stop = () => {
    if (state.current) cancelAnimationFrame(state.current.frame)
    state.current = null
    setCharge(null)
  }
  useEffect(() => () => { if (state.current) cancelAnimationFrame(state.current.frame) }, [])
  const tick = () => {
    const held = state.current
    if (!held) return
    const elapsed = performance.now() - held.start
    const level = Math.min(levels - 1, Math.floor(elapsed / STEP_MS))
    held.level = level
    setCharge({ level, fill: Math.min(1, elapsed / (STEP_MS * Math.max(1, levels - 1))) })
    held.frame = requestAnimationFrame(tick)
  }
  const handlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!enabled || event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      if (levels < 2) return
      state.current = { start: performance.now(), frame: 0, level: 0 }
      tick()
    },
    onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!enabled || event.button !== 0) return
      const level = state.current?.level ?? 0
      const inside = event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))
      stop()
      if (inside) send(level)
    },
    onPointerCancel: stop,
    onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => { if (event.key === "Escape") stop() },
    onClick: (event: ReactMouseEvent<HTMLButtonElement>) => { if (event.detail === 0 && enabled) send(0) },
  }
  return { charge, handlers }
}

export function ChargeBars(props: { levels: number; level: number }): ReactNode {
  if (props.levels < 2) return null
  return <span className="charge-bars" aria-hidden="true">{Array.from({ length: props.levels }, (_, index) => <i key={index} className={index <= props.level ? "lit" : ""} />)}</span>
}
