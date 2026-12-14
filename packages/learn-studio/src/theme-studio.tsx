import { ACCENT_SWATCHES, BOARD_SWATCHES, PALETTES, formatHour, type FontPair, type Mode, type NightPage, type Phase, type Theme } from "./theme.js"

const FONT_LABELS: Record<FontPair, { label: string }> = {
  "grotesque-serif": { label: "Grotesque and serif" },
  sans: { label: "All sans" },
  mono: { label: "Lab notebook" },
}
const NIGHT_LABELS: Record<NightPage, string> = { warm: "Warm gray", black: "True black", sepia: "Sepia" }
const FONT_PAIRS: FontPair[] = ["grotesque-serif", "sans", "mono"]
const NIGHT_PAGE_KEYS: NightPage[] = ["warm", "black", "sepia"]
const MODES: Mode[] = ["light", "auto", "dark"]
const PHASES: Phase[] = ["day", "dusk", "night"]
const PHASE_LABELS: Record<Phase, string> = { day: "Day", dusk: "Dusk", night: "Night" }

/** Picks a palette, board, accent, fonts and the day-to-night schedule. Changes apply as you click. */
export function ThemeStudio(props: { theme: Theme; course: string; onClose: () => void }) {
  const { theme } = props
  const { choice } = theme
  const autoTitle = `Night ${formatHour(theme.schedule.sunset)} to ${formatHour(theme.schedule.sunrise)}`
  return (
    <div className="theme-scrim" role="presentation" onClick={props.onClose}>
      <section className="sheet theme-studio" role="dialog" aria-label="Theme" onClick={(event) => event.stopPropagation()}>
        <div className="theme-head">
          <h2>Theme</h2>
          <button type="button" className="ghost" onClick={props.onClose} aria-label="Close">Close</button>
        </div>

        <h3>Palette</h3>
        <div className="palette-grid">
          {PALETTES.map((palette) => (
            <button key={palette.name} type="button" className={choice.palette === palette.name && !choice.board && !choice.accent ? "palette selected" : "palette"} onClick={() => theme.update({ palette: palette.name, board: undefined, accent: undefined })}>
              <span className="palette-swatch" style={{ background: palette.board }}>
                <span style={{ background: palette.paper }} />
                <span className="dot" style={{ background: palette.accent }} />
                <span className="dot" style={{ background: palette.tileA }} />
                <span className="dot" style={{ background: palette.tileB }} />
              </span>
              <span className="palette-name">{palette.name}</span>
            </button>
          ))}
        </div>

        <div className="theme-two">
          <div>
            <h3>Board</h3>
            <div className="swatches">
              {BOARD_SWATCHES.map((color) => <button key={color} type="button" aria-label={`Board ${color}`} aria-pressed={choice.board === color} className="swatch" style={{ background: color }} onClick={() => theme.update({ board: color })} />)}
              <label className="swatch custom" aria-label="Pick any board color"><input type="color" value={choice.board ?? theme.colors.board} onChange={(event) => theme.update({ board: event.target.value })} />+</label>
            </div>
          </div>
          <div>
            <h3>Highlight</h3>
            <div className="swatches">
              {ACCENT_SWATCHES.map((color) => <button key={color} type="button" aria-label={`Highlight ${color}`} aria-pressed={choice.accent === color} className="swatch" style={{ background: color }} onClick={() => theme.update({ accent: color })} />)}
              <label className="swatch custom" aria-label="Pick any highlight color"><input type="color" value={choice.accent ?? theme.colors.accent} onChange={(event) => theme.update({ accent: event.target.value })} />+</label>
            </div>
          </div>
        </div>

        <h3>Type</h3>
        <div className="font-pick">
          {FONT_PAIRS.map((fonts) => (
            <button key={fonts} type="button" className={choice.fonts === fonts ? "font-option selected" : "font-option"} onClick={() => theme.update({ fonts })}>
              <span className={`font-sample fonts-${fonts}`}>Aa</span>
              <strong>{FONT_LABELS[fonts].label}</strong>
            </button>
          ))}
        </div>

        <h3>Light and dark</h3>
        <div className="seg on-paper" role="group" aria-label="Mode">
          {MODES.map((mode) => <button key={mode} type="button" title={mode === "auto" ? autoTitle : undefined} aria-pressed={choice.mode === mode} onClick={() => theme.update({ mode })}>{mode === "auto" ? "Auto" : mode === "light" ? "Light" : "Dark"}</button>)}
        </div>
        <div className="theme-two">
          <div>
            <h3>Night page</h3>
            <div className="seg on-paper" role="group" aria-label="Night page">
              {NIGHT_PAGE_KEYS.map((page) => <button key={page} type="button" aria-pressed={choice.nightPage === page} onClick={() => theme.update({ nightPage: page })}>{NIGHT_LABELS[page]}</button>)}
            </div>
          </div>
          <div>
            <h3>Preview</h3>
            <div className="seg on-paper" role="group" aria-label="Preview a time of day">
              <button type="button" aria-pressed={!theme.preview} onClick={() => theme.setPreview(null)}>Now</button>
              {PHASES.map((phase) => <button key={phase} type="button" aria-pressed={theme.preview === phase} onClick={() => theme.setPreview(phase)}>{PHASE_LABELS[phase]}</button>)}
            </div>
          </div>
        </div>

        <div className="theme-foot">
          <div className="seg on-paper" role="group" aria-label="Apply to">
            <button type="button" aria-pressed={theme.scope === "course"} onClick={() => theme.update({}, "course")}>Just {props.course}</button>
            <button type="button" aria-pressed={theme.scope === "all"} onClick={() => theme.update({}, "all")}>Every course</button>
          </div>
          <button type="button" className="ghost" onClick={theme.reset}>Reset</button>
        </div>
      </section>
    </div>
  )
}
