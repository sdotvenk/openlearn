import { join } from "node:path";
import { KIT_MARKUP, VIEW_MARKUP } from "./block-markup.js";

export type Recipe = { id: string; title: string; glyph: string; starter: boolean; guide: string; html?: string };

export const RECIPES_SKILL = "app-recipes";
export const RECIPES_FOLDER = join(".opencode", "skills", RECIPES_SKILL);

const TEXTBOOK_HTML = "<style>\n  :root { --side: 260px; }\n  * { box-sizing: border-box; }\n  html, body { height: 100%; }\n  body { display: grid; grid-template-columns: var(--side) minmax(0, 1fr); background: var(--paper, var(--card)); transition: grid-template-columns 220ms ease; }\n  body.collapsed { grid-template-columns: 52px minmax(0, 1fr); }\n  nav { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--rule); background: var(--card); }\n  .nav-head { display: flex; align-items: center; gap: 6px; height: 52px; padding: 0 8px 0 16px; flex: none; }\n  .nav-head strong { flex: 1; min-width: 0; font-size: 12px; letter-spacing: .07em; text-transform: uppercase; color: var(--muted); white-space: nowrap; overflow: hidden; }\n  body.collapsed .nav-head { padding: 0 8px; justify-content: center; }\n  body.collapsed .nav-head strong { display: none; }\n  button { font: inherit; color: inherit; cursor: pointer; }\n  .icon { width: 36px; height: 36px; flex: none; display: grid; place-items: center; border: 0; border-radius: 10px; background: transparent; color: var(--muted); }\n  .icon:hover { background: color-mix(in srgb, var(--ink) 6%, transparent); color: var(--ink); }\n  .icon svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }\n  .chapters { flex: 1; min-height: 0; overflow: auto; padding: 4px 8px 16px; display: grid; align-content: start; gap: 2px; }\n  .chapter { display: grid; grid-template-columns: 28px minmax(0, 1fr); align-items: center; gap: 6px; width: 100%; min-height: 36px; padding: 6px 8px; border: 0; border-radius: 10px; background: transparent; text-align: left; font-size: 14px; font-weight: 600; color: var(--ink); }\n  .chapter:hover { background: color-mix(in srgb, var(--ink) 5%, transparent); }\n  .chapter.on { background: color-mix(in srgb, var(--hl) 22%, transparent); }\n  .n { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 12px; font-family: var(--font-mono); font-size: 11px; color: var(--muted); }\n  .chapter.on .n { background: var(--hl); color: var(--hl-ink); }\n  .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n  .sections { display: grid; gap: 1px; margin: 2px 0 8px 34px; }\n  .section { width: 100%; padding: 5px 8px; border: 0; border-radius: 8px; background: transparent; text-align: left; font-size: 13px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n  .section:hover, .section.on { color: var(--ink); background: color-mix(in srgb, var(--ink) 5%, transparent); }\n  .section.fresh::after { content: \"\"; display: inline-block; width: 6px; height: 6px; margin-left: 6px; border-radius: 3px; background: var(--hl); vertical-align: middle; }\n  body.collapsed .chapter { grid-template-columns: 1fr; justify-items: center; padding: 6px 0; }\n  body.collapsed .chapter.on { background: transparent; }\n  @media (max-width: 760px) { :root { --side: 210px; } }\n  body.collapsed .title, body.collapsed .sections { display: none; }\n  main { position: relative; min-width: 0; min-height: 0; }\n  iframe { width: 100%; height: 100%; border: 0; display: block; background: var(--paper, var(--card)); }\n  .toast { position: absolute; left: 50%; top: 14px; transform: translate(-50%, -8px); opacity: 0; padding: 7px 14px; border-radius: 999px; background: var(--board, var(--ink)); color: var(--chalk, var(--card)); font-size: 13px; font-weight: 600; transition: opacity 200ms, transform 200ms; pointer-events: none; }\n  .toast.show { opacity: 1; transform: translate(-50%, 0); }\n  .empty { padding: 40px; color: var(--muted); }\n  @media (max-width: 560px) { body, body.collapsed { grid-template-columns: minmax(0, 1fr); } nav { display: none; } body.nav-open nav { display: flex; position: absolute; inset: 0; z-index: 3; } }\n</style>\n<nav aria-label=\"Chapters\">\n  <div class=\"nav-head\"><strong>Contents</strong><button class=\"icon\" id=\"collapse\" type=\"button\" aria-label=\"Collapse contents\"><svg viewBox=\"0 0 24 24\"><path d=\"M15 6l-6 6 6 6\"/></svg></button></div>\n  <div class=\"chapters\" id=\"chapters\"></div>\n</nav>\n<main><iframe id=\"page\" title=\"Chapter\" sandbox=\"allow-scripts\"></iframe><div class=\"toast\" id=\"toast\" role=\"status\"></div></main>\n<script>\n(function () {\n  var ol = window.openlearn;\n  var state = { chapters: [], file: \"\", section: \"\", collapsed: false, seen: {} };\n  var page = document.getElementById(\"page\");\n  var list = document.getElementById(\"chapters\");\n  var toast = document.getElementById(\"toast\");\n  var fresh = {};\n\n  function el(tag, attrs, children) {\n    var node = document.createElement(tag);\n    Object.keys(attrs || {}).forEach(function (key) {\n      if (key === \"text\") node.textContent = attrs[key];\n      else if (key.indexOf(\"on\") === 0) node.addEventListener(key.slice(2), attrs[key]);\n      else node.setAttribute(key, attrs[key]);\n    });\n    (children || []).forEach(function (child) { if (child) node.appendChild(child); });\n    return node;\n  }\n\n  function persist() { ol.save({ file: state.file, collapsed: state.collapsed, seen: state.seen }).catch(function () {}); }\n\n  function setCollapsed(value) {\n    state.collapsed = value;\n    document.body.classList.toggle(\"collapsed\", value);\n    var button = document.getElementById(\"collapse\");\n    button.setAttribute(\"aria-label\", value ? \"Show contents\" : \"Collapse contents\");\n    button.innerHTML = value ? '<svg viewBox=\"0 0 24 24\"><path d=\"M4 6h16M4 12h16M4 18h10\"/></svg>' : '<svg viewBox=\"0 0 24 24\"><path d=\"M15 6l-6 6 6 6\"/></svg>';\n  }\n\n  function render() {\n    list.innerHTML = \"\";\n    state.chapters.forEach(function (chapter) {\n      var on = chapter.file === state.file;\n      list.appendChild(el(\"button\", { type: \"button\", class: on ? \"chapter on\" : \"chapter\", title: chapter.title, onclick: function () { open(chapter.file); } }, [\n        el(\"span\", { class: \"n\", text: String(chapter.number) }),\n        el(\"span\", { class: \"title\", text: chapter.title })\n      ]));\n      if (on && chapter.sections.length) {\n        list.appendChild(el(\"div\", { class: \"sections\" }, chapter.sections.map(function (section) {\n          var classes = \"section\" + (section.olId === state.section ? \" on\" : \"\") + (fresh[section.olId] ? \" fresh\" : \"\");\n          return el(\"button\", { type: \"button\", class: classes, title: section.title, onclick: function () { goto(section.olId); } }, [document.createTextNode((section.number ? section.number + \"  \" : \"\") + section.title)]);\n        })));\n      }\n    });\n    if (!state.chapters.length) list.appendChild(el(\"p\", { class: \"empty\", text: \"No chapters yet\" }));\n  }\n\n  function current() { return state.chapters.find(function (chapter) { return chapter.file === state.file; }); }\n\n  function load(file, keepPlace) {\n    return ol.course(\"chapterDocument\", { file: file }).then(function (doc) {\n      page.srcdoc = doc;\n      if (!keepPlace) state.section = \"\";\n    });\n  }\n\n  function open(file) {\n    state.file = file;\n    fresh = {};\n    render();\n    load(file, false);\n    persist();\n  }\n\n  function goto(olId) {\n    state.section = olId;\n    page.contentWindow && page.contentWindow.postMessage({ type: \"goto\", olId: olId }, \"*\");\n    render();\n  }\n\n  function show(text) {\n    toast.textContent = text;\n    toast.classList.add(\"show\");\n    setTimeout(function () { toast.classList.remove(\"show\"); }, 2600);\n  }\n\n  function refresh(announce) {\n    return ol.course(\"chapters\").then(function (chapters) {\n      var before = current();\n      var known = {};\n      (before ? before.sections : []).forEach(function (section) { known[section.olId] = true; });\n      state.chapters = chapters;\n      if (!state.file || !current()) state.file = chapters.length ? chapters[0].file : \"\";\n      var after = current();\n      var added = announce && after ? after.sections.filter(function (section) { return !known[section.olId]; }) : [];\n      added.forEach(function (section) { fresh[section.olId] = true; });\n      render();\n      if (!state.file) return;\n      return load(state.file, true).then(function () {\n        if (added.length) {\n          show(\"New: \" + added[added.length - 1].title);\n          setTimeout(function () { goto(added[added.length - 1].olId); }, 400);\n        }\n      });\n    });\n  }\n\n  addEventListener(\"message\", function (event) {\n    if (event.source !== page.contentWindow || !event.data) return;\n    var data = event.data;\n    if (data.type === \"position\" && data.olId) { state.section = String(data.olId); render(); }\n    if (data.type === \"selection\" && data.olId && data.text) ol.select(String(data.olId), String(data.text).slice(0, 400));\n    if (data.type === \"ready\" && state.section) page.contentWindow.postMessage({ type: \"goto\", olId: state.section }, \"*\");\n    if ((data.type === \"asset\" || data.type === \"cards-add\") && data.requestId) {\n      var task = data.type === \"asset\" ? ol.course(\"asset\", { path: String(data.path) }) : ol.course(\"addCards\", { deck: data.deck, cards: data.cards });\n      task.then(function (value) {\n        page.contentWindow.postMessage({ type: \"reply\", requestId: data.requestId, ok: true, value: value }, \"*\");\n      }, function (error) {\n        page.contentWindow.postMessage({ type: \"reply\", requestId: data.requestId, ok: false, error: String(error && error.message || error) }, \"*\");\n      });\n    }\n  });\n\n  document.getElementById(\"collapse\").addEventListener(\"click\", function () { setCollapsed(!state.collapsed); persist(); });\n  ol.onCourseChange(function () { refresh(true); });\n  ol.onContext(function (context) { if (context && context.chapter && context.chapter !== state.file && state.chapters.some(function (chapter) { return chapter.file === context.chapter; })) open(context.chapter); });\n  ol.load().then(function (saved) {\n    if (saved && typeof saved === \"object\") {\n      state.file = (ol.context && ol.context.chapter) || saved.file || \"\";\n      state.seen = saved.seen || {};\n      setCollapsed(Boolean(saved.collapsed));\n    }\n    return refresh(false);\n  }).catch(function () { refresh(false); });\n})();\n</script>\n";

const FLASHCARDS_HTML = "<style>\n  * { box-sizing: border-box; }\n  html, body { height: 100%; }\n  body { display: grid; grid-template-rows: auto minmax(0, 1fr); background: var(--paper, var(--card)); }\n  button { font: inherit; color: inherit; cursor: pointer; }\n  header { display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--rule); }\n  select { flex: 1; min-width: 0; height: 36px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--rule); background: var(--card); color: var(--ink); font: inherit; font-weight: 600; }\n  .count { font-family: var(--font-mono); font-size: 12px; color: var(--muted); white-space: nowrap; }\n  .bar { height: 3px; background: color-mix(in srgb, var(--ink) 8%, transparent); }\n  .bar span { display: block; height: 100%; background: var(--hl); transition: width 240ms ease; }\n  main { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; gap: 14px; padding: 16px; min-height: 0; }\n  .card { display: grid; place-items: center; min-height: 0; overflow: auto; padding: 24px; border: 1px solid var(--rule); border-radius: 18px; background: var(--card); text-align: center; font-family: var(--font-read, var(--font-ui)); font-size: clamp(18px, 3.2vw, 26px); line-height: 1.45; }\n  .card.back { background: color-mix(in srgb, var(--hl) 12%, var(--card)); }\n  .card small { display: block; margin-top: 14px; font-family: var(--font-mono); font-size: 12px; color: var(--muted); }\n  .row { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 8px; }\n  .row button { height: 44px; border: 0; border-radius: 12px; font-weight: 650; }\n  .reveal { background: var(--board, var(--ink)); color: var(--chalk, var(--card)); }\n  .again { background: #F6C7BD; color: #6B1E10; }\n  .hard { background: #F8E2A8; color: #5A4300; }\n  .good { background: #C9D8F8; color: #17346E; }\n  .easy { background: #C6EAD5; color: #0F4D2C; }\n  .done { display: grid; place-items: center; text-align: center; color: var(--muted); }\n  .done strong { display: block; font-size: 22px; color: var(--ink); margin-bottom: 6px; }\n</style>\n<header><select id=\"deck\" aria-label=\"Deck\"></select><span class=\"count\" id=\"count\"></span></header>\n<main id=\"main\"></main>\n<script>\n(function () {\n  var ol = window.openlearn;\n  var deckSelect = document.getElementById(\"deck\");\n  var main = document.getElementById(\"main\");\n  var count = document.getElementById(\"count\");\n  var state = { deck: \"\", cards: [], index: 0, shown: false, right: 0 };\n  var GRADES = [[\"again\", \"Again\"], [\"hard\", \"Hard\"], [\"good\", \"Good\"], [\"easy\", \"Easy\"]];\n\n  function el(tag, attrs, children) {\n    var node = document.createElement(tag);\n    Object.keys(attrs || {}).forEach(function (key) {\n      if (key === \"text\") node.textContent = attrs[key];\n      else if (key.indexOf(\"on\") === 0) node.addEventListener(key.slice(2), attrs[key]);\n      else node.setAttribute(key, attrs[key]);\n    });\n    (children || []).forEach(function (child) { if (child) node.appendChild(child); });\n    return node;\n  }\n\n  function render() {\n    main.innerHTML = \"\";\n    var card = state.cards[state.index];\n    var total = state.cards.length;\n    count.textContent = card ? (state.index + 1) + \" of \" + total : \"\";\n    var bar = el(\"div\", { class: \"bar\" }, [el(\"span\", { style: \"width:\" + (total ? Math.round(100 * state.index / total) : 100) + \"%\" })]);\n    main.appendChild(bar);\n    if (!card) {\n      main.appendChild(el(\"div\", { class: \"done\" }, [el(\"div\", {}, [el(\"strong\", { text: total ? \"Done for now\" : \"Nothing due\" }), el(\"span\", { text: total ? \"You remembered \" + state.right + \" of \" + total + \".\" : \"Come back when cards are due.\" })])]));\n      return;\n    }\n    var face = el(\"div\", { class: state.shown ? \"card back\" : \"card\", \"data-ol-id\": \"card-\" + card.id, \"data-ol-label\": card.front.slice(0, 120), \"aria-live\": \"polite\" }, [\n      el(\"div\", {}, [document.createTextNode(state.shown ? card.back : card.front), state.shown && card.cite ? el(\"small\", { text: card.cite }) : null])\n    ]);\n    face.addEventListener(\"click\", function () { if (!state.shown) { state.shown = true; render(); } });\n    main.appendChild(face);\n    main.appendChild(state.shown\n      ? el(\"div\", { class: \"row\" }, GRADES.map(function (grade) { return el(\"button\", { type: \"button\", class: grade[0], text: grade[1], onclick: function () { review(grade[0]); } }); }))\n      : el(\"div\", { class: \"row\" }, [el(\"button\", { type: \"button\", class: \"reveal\", text: \"Show answer\", onclick: function () { state.shown = true; render(); } })]));\n  }\n\n  function review(grade) {\n    var card = state.cards[state.index];\n    if (!card) return;\n    ol.course(\"review\", { deck: state.deck, cardId: card.id, grade: grade }).catch(function () {});\n    if (grade !== \"again\") state.right += 1;\n    state.index += 1;\n    state.shown = false;\n    render();\n  }\n\n  function loadDeck(id) {\n    state.deck = id;\n    ol.save({ deck: id }).catch(function () {});\n    return ol.course(\"due\", { deck: id }).then(function (result) {\n      state.cards = result.due || [];\n      state.index = 0;\n      state.shown = false;\n      state.right = 0;\n      render();\n    });\n  }\n\n  function loadDecks(preferred) {\n    return ol.course(\"decks\").then(function (result) {\n      var decks = result.decks || [];\n      deckSelect.innerHTML = \"\";\n      decks.forEach(function (deck) { deckSelect.appendChild(el(\"option\", { value: deck.id, text: deck.title + (deck.due ? \"  \u00b7  \" + deck.due + \" due\" : \"\") })); });\n      var pick = decks.find(function (deck) { return deck.id === preferred; }) || decks[0];\n      if (!pick) { state.cards = []; render(); return; }\n      deckSelect.value = pick.id;\n      return loadDeck(pick.id);\n    });\n  }\n\n  addEventListener(\"keydown\", function (event) {\n    if (event.target instanceof HTMLSelectElement) return;\n    if (event.key === \" \" && !state.shown) { event.preventDefault(); state.shown = true; render(); }\n    var index = [\"1\", \"2\", \"3\", \"4\"].indexOf(event.key);\n    if (state.shown && index >= 0) review(GRADES[index][0]);\n  });\n  deckSelect.addEventListener(\"change\", function () { loadDeck(deckSelect.value); });\n  ol.onCourseChange(function () { loadDecks(state.deck); });\n  var start = ol.context && ol.context.deck;\n  ol.load().then(function (saved) { return loadDecks(start || (saved && saved.deck) || \"\"); }).catch(function () { loadDecks(\"\"); });\n})();\n</script>\n";

const BRIDGE_REFERENCE = `Every app is one self-contained HTML page that runs sandboxed with no network. It reaches the course only through window.openlearn:
- openlearn.load() and openlearn.save(value) keep the app's own JSON state.
- openlearn.course("chapters") -> [{ file, number, title, sections: [{ olId, number, title }] }]
- openlearn.course("chapterDocument", { file }) -> a full chapter page in the course's book style; show it in an inner iframe (srcdoc, sandbox="allow-scripts"). It posts "position", "selection", "ready", "asset" and "cards-add" messages to its parent; answer "asset" with openlearn.course("asset", { path }) and "cards-add" with openlearn.course("addCards", { deck, cards }), replying { type: "reply", requestId, ok, value }. Send { type: "goto", olId } to scroll it.
- openlearn.course("decks") -> { decks: [{ id, title, cards, due }] }; openlearn.course("due", { deck }) -> { due: [{ id, front, back, cite? }] }; openlearn.course("review", { deck, cardId, grade: "again" | "hard" | "good" | "easy" }); openlearn.course("addCards", { deck, cards: [{ front, back, cite? }] })
- openlearn.onCourseChange(fn) runs after every tutor turn, when the textbook, decks or apps may have changed. Reload what you show.
- openlearn.select(olId, label), or data-ol-id and data-ol-label on any element, lets the student point at that part and ask about it. openlearn.ask(text) asks the tutor directly.
- openlearn.context, openlearn.onContext(fn), openlearn.openChapter(file), openlearn.runPython(code) and openlearn.exec(command) work as described in app_save.`;

const STYLE_RULES = `Follow the studio style guide (packages/learn-studio/DESIGN.md):
- Use the theme variables, never fixed colours for surfaces or text: --paper, --card, --ink, --muted, --rule, --hl and --hl-ink for the accent, --board and --chalk for dark controls, --font-ui, --font-read for reading text, --font-mono.
- No explanatory subtext about how to use the app. Few controls, aligned on one baseline, at least 36px tall.
- Content fits its container at any size, from a phone to a full window, a split pane or a card on the canvas.`;

const BUILDING_BLOCKS = `Build with OpenLearn's building blocks before writing your own controls, plots or layout. They already follow the course theme and the style rules, take far less code, and keep the values the student set when you save a new version of the app:
${KIT_MARKUP}
${VIEW_MARKUP}
- Script reads and sets the same values with olState.get(name), olState.set(name, value) and olState.watch(fn). Blocks added by script are drawn as they appear.
Write your own canvas, SVG or HTML only for what the blocks cannot show, and keep it inside the same layout.`;

const SKILL = `---
name: "${RECIPES_SKILL}"
description: "Recipes for building course apps. Read this before app_save, and start every new app from the closest recipe."
---

# App recipes

Everything the student sees in the studio is an app, including the textbook and flashcards. Each folder here is a recipe: RECIPE.md says what the app is for and what to keep, and app.html, when there is one, is a working starting point. The textbook and flashcards apps in this course were installed from their recipes.

To make or change an app:
1. Pick the closest recipe and read its RECIPE.md, and its app.html when there is one.
2. Change what the student asked for. Keep the bridge calls and the style rules.
3. Save it with app_save. To change an existing app, save it with the same id; the student's saved state stays.

The student can add a recipe by creating a folder here with a RECIPE.md, and optionally an app.html.

Recipes shipped with the course:
- textbook: the running textbook, with chapters in a collapsible sidebar.
- flashcards: spaced review of the course decks.
- simulator: an interactive model of one idea, such as an attention map you can poke at.
- drill: endless practice on one skill.

${BRIDGE_REFERENCE}

${BUILDING_BLOCKS}

${STYLE_RULES}
`;

const TEXTBOOK_GUIDE = `# Running textbook

The course textbook as an app. It lists chapters in a collapsible sidebar, shows the current chapter in the course's book style, and reloads after every tutor turn so new sections appear while the student works. New sections get a dot and the app scrolls to them.

Keep:
- The chapter list and the collapsible sidebar.
- chapterDocument in an inner iframe, so the book style guide, math and interactive blocks stay intact.
- The relay of "selection", "asset" and "cards-add" messages, and onCourseChange.

Good changes: a reading progress bar, per-chapter notes saved with openlearn.save, a glossary pane from the outline, a focus mode.
`;

const FLASHCARDS_GUIDE = `# Flashcards

Spaced review of the course decks. Pick a deck, show the front, reveal the back, grade it Again, Hard, Good or Easy. Grades go to the course's review schedule, so the Study view and the tutor see them.

Keep:
- course("due") for what to show and course("review") for every grade.
- Keyboard: Space reveals, 1 to 4 grade.
- data-ol-id on the card, so the student can ask about it.

Good changes: a cloze mode, typing the answer before revealing, a mistakes-only deck, images from the course.
`;

const SIMULATOR_GUIDE = `# Simulator

An interactive model of one idea: sliders or a draggable diagram on one side, a live plot or picture on the other, and a one-line readout of the key quantity.

Shape:
- One idea per simulator. Name it after the idea, not the technique.
- Start from the building blocks: <ol-slider> controls in an <ol-panel> beside an <ol-plot>, and an <ol-value> readout. Draw with canvas or SVG only what a plot cannot show, driven by olState.watch; keep each redraw under 16 ms.
- Give each meaningful part data-ol-id and data-ol-label, so the student can point at it and ask.
- Save the last settings with openlearn.save, so they are there next time the course opens.
- Use openlearn.runPython only when the maths needs numpy; draw from the returned numbers yourself.
`;

const DRILL_GUIDE = `# Drill

Short practice on one skill: a question, an answer box or choices, instant checking, and the next question. Ends with a score.

Shape:
- Generate questions in the page from parameters, so the drill never runs out.
- Check answers in the page. Show the worked step only after an answer.
- Save attempts with openlearn.save, so the tutor can read them with app_state.
- Offer openlearn.ask("Help me with: ...") on a wrong answer.
`;

export const RECIPES: Recipe[] = [
  { id: "textbook", title: "Textbook", glyph: "T", starter: true, guide: TEXTBOOK_GUIDE, html: TEXTBOOK_HTML },
  { id: "flashcards", title: "Flashcards", glyph: "F", starter: true, guide: FLASHCARDS_GUIDE, html: FLASHCARDS_HTML },
  { id: "simulator", title: "Simulator", glyph: "S", starter: false, guide: SIMULATOR_GUIDE },
  { id: "drill", title: "Drill", glyph: "D", starter: false, guide: DRILL_GUIDE },
];

export function recipeSkillFiles(): Record<string, string> {
  const files: Record<string, string> = { "SKILL.md": SKILL };
  for (const recipe of RECIPES) {
    files[`${recipe.id}/RECIPE.md`] = recipe.guide;
    if (recipe.html) files[`${recipe.id}/app.html`] = recipe.html;
  }
  return files;
}

export function starterRecipes(): Recipe[] {
  return RECIPES.filter((recipe) => recipe.starter && recipe.html);
}
