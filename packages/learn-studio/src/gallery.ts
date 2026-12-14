export const BLOCK_GALLERY_FILE = ":blocks"

type Sample = { tag: string; name: string; use: string; spec?: unknown; inner?: string; attrs?: string }

function attr(value: unknown): string {
  return JSON.stringify(value).replace(/&/g, "&amp;").replace(/'/g, "&#39;")
}

const SAMPLES: Sample[] = [
  {
    tag: "ol-table", name: "Table", use: "Reference tables the learner can cover and recall cell by cell, with an optional play button per row: conjugations, declensions, truth tables, unit conversions, comparison charts.",
    spec: { title: "Present tense of a regular verb", columns: ["Person", "Form", "Meaning"], rowHeaders: true, rows: [["I", "parl<b>o</b>", "I speak"], ["you", "parl<b>i</b>", "you speak"], ["she / he", "parl<b>a</b>", "she / he speaks"]], speak: { column: 1, lang: "it" } },
  },
  {
    tag: "ol-match", name: "Match", use: "Pair things up: picture to word, term to definition, symbol to meaning, sound to spelling. Results go to the activity log.",
    spec: { title: "Match each term", pairs: [{ left: { text: "Derivative" }, right: { text: "Instantaneous rate of change" } }, { left: { text: "Integral" }, right: { text: "Accumulated area under a curve" } }, { left: { text: "Limit" }, right: { text: "The value a function approaches" } }] },
  },
  {
    tag: "ol-cards", name: "Flashcards", use: "A small deck inside the page. The learner flips through it, and one tap adds it to their spaced-repetition reviews in Study.",
    spec: { deck: "Block gallery sample", cards: [{ front: "What does \\(\\frac{d}{dx} x^2\\) equal?", back: "\\(2x\\)" }, { front: "What is a prerequisite?", back: "Something you need to understand first." }] },
  },
  {
    tag: "ol-example", name: "Worked example", use: "A problem with its solution folded step by step, so the learner can try first and check one step at a time.",
    spec: { title: "Solve for x", problem: "\\(3x + 5 = 20\\)", steps: [{ title: "Subtract 5 from both sides", body: "Keep the equation balanced.", work: "\\(3x = 15\\)" }, { title: "Divide both sides by 3", body: "Isolate x.", work: "\\(x = 5\\)" }], answer: "\\(x = 5\\). Check: \\(3 \\cdot 5 + 5 = 20\\)." },
  },
  {
    tag: "ol-callout", name: "Callout", use: "Definitions, theorems, rules, exceptions, common mistakes, tips. It wraps ordinary text, so it can hold anything, and each passage inside can still be highlighted.",
    attrs: ' data-kind="mistake" data-title="Common mistake"', inner: '<p data-ol-id="gallery-callout-p">Writing \\((a+b)^2 = a^2 + b^2\\). The middle term \\(2ab\\) is missing.</p>',
  },
  {
    tag: "ol-figure", name: "Figure", use: "A picture from the learner's material, or drawn by the tutor, with labeled areas that can be hidden and quizzed.",
    spec: { src: "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="400" height="200" fill="#eef2fb"/><circle cx="110" cy="100" r="60" fill="#3b6fd8" opacity=".75"/><rect x="230" y="50" width="120" height="100" rx="10" fill="#2f9e6e" opacity=".75"/></svg>'), alt: "A circle and a rectangle", caption: "Tap a numbered area to reveal its label.", quiz: true, regions: [{ x: 12, y: 20, w: 31, h: 60, label: "Circle" }, { x: 57, y: 25, w: 30, h: 50, label: "Rectangle" }] },
  },
  {
    tag: "ol-code", name: "Code", use: "Code to read, copy or edit, with its expected output revealed on request.",
    spec: { language: "Python", editable: true, code: "def mean(values):\n    return sum(values) / len(values)\n\nprint(mean([2, 4, 9]))", output: "5.0" },
  },
  {
    tag: "ol-audio", name: "Listen", use: "A spoken segment in any language the device has a voice for, or a sound file from the learner's material. The words can show before, after, or not at all, with a prompt to repeat it aloud.",
    spec: { label: "Listen, then repeat", text: "Bonjour, je m'appelle Camille.", lang: "fr", transcript: "after", repeat: true },
  },
  {
    tag: "ol-dialogue", name: "Dialogue", use: "A scripted conversation with a voice per role. The learner can take a role: their lines stay hidden and playback waits for them to speak.",
    spec: { title: "At the café", lang: "es", roles: [{ name: "Server" }, { name: "Guest" }], lines: [{ role: "Server", text: "Buenos días, ¿qué desea?", translation: "Good morning, what would you like?" }, { role: "Guest", text: "Un café con leche, por favor.", translation: "A coffee with milk, please." }, { role: "Server", text: "Enseguida.", translation: "Right away." }] },
  },
]

const EXISTING = [
  ["ol-graph", "Interactive graphs with sliders for parameters."],
  ["ol-steps", "A step-through of a procedure or derivation."],
  ["ol-quiz", "Choice, numeric and short-answer checks with explanations."],
  ["ol-diagram", "Nodes and arrows: processes, hierarchies, cause and effect."],
  ["Math", "LaTeX between \\( \\) or \\[ \\]."],
  ["Anything else", "Any HTML, SVG, canvas or script the tutor writes for this book, with no network access."],
]

export const blockGalleryHtml = `<!doctype html><html><head><title>Book blocks</title></head><body>
<h1 data-ol-id="gallery">Book blocks</h1>
<p data-ol-id="gallery-intro">These are the pieces a chapter can be built from. Nothing here is chosen for you: tell the tutor which ones fit how you want to learn, how much prose you want around them, and what each chapter should end with, and it will write a sample chapter in that form for you to react to.</p>
${SAMPLES.map((sample, index) => `<section data-ol-id="gallery-${index}">
<h2>${sample.name} <code>&lt;${sample.tag}&gt;</code></h2>
<p>${sample.use}</p>
<${sample.tag}${sample.spec === undefined ? "" : ` data-spec='${attr(sample.spec)}'`}${sample.attrs ?? ""}>${sample.inner ?? ""}</${sample.tag}>
</section>`).join("\n")}
<section data-ol-id="gallery-existing">
<h2>Also available</h2>
<ul>${EXISTING.map(([name, use]) => `<li><strong>${name}</strong>: ${use}</li>`).join("")}</ul>
</section>
</body></html>`
