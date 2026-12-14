# Self-learning: turn any book or material into a course

Status: S1 is being built in two parts. Part 1 (the book side: self-study start, EPUB and HTML reading, the learning map, book blocks and the setup, book-design and subject-profile skills) is in this branch. Part 2 (the activity format, checkers, Practice tab and assessment-designer skill) is built on top of it.

## Goal

A learner drops in a book, a stack of PDFs, a set of notes or a topic they
want to learn, and OpenLearn turns it into an interactive course: a living
textbook that explains things at their level, a tutor they can talk to, and
assessments the learner and the agents build together. It has to work for
any subject, from a spoken language to a branch of mathematics to a craft,
with activities that fit that subject.

OpenLearn's role stays narrow. It supplies general tools: reading and
citing material, writing the companion book, drawing and animating,
quizzing and grading, scheduling, tracking mastery. It does not write or
sell courses, and it does not train or host models. Everything a course
contains is made in the learner's own workspace by the learner and the
model they chose, from material they bring.

A second rule follows from that: **OpenLearn never picks a format for a
subject on its own.** There is no "language mode" or "math mode" in code,
and no setup step that silently decides what a book or its assessments
look like. OpenLearn builds the infrastructure (book blocks, chapter
templates, activity checkers, the learning map) and the learner shapes
them with the agent. The agent can suggest when asked; the learner
decides, and nothing is applied until they say so.

## Recommendation: one interface, two origins

Courses and self-learning should be the same kind of workspace with the
same studio (Book, Canvas, Study, Media, Voice, Sources, Plan). What
differs is where the structure comes from. `course.json` gains an
`origin` field:

- **Class.** Someone else runs it. The syllabus, the instructor, the LMS
  and the exam dates set the structure and the pace. This is the course
  workspace that exists today.
- **Self-study.** The learner runs it. A book (or any material) and the
  learner's own goal set the structure, and the learner sets the pace.

Why one interface rather than two apps:

1. Almost every tool is the same. Highlight-to-explain, the canvas,
   flashcards, quizzes, media lessons, voice and mastery tracking all
   work the same way whatever the origin. Two products would mean two
   copies of each, drifting apart.
2. Learners mix them. A student in a class often has a second book they
   are working through on their own, and a self-learner may later join a
   class on the same subject. With one model, a class can carry a
   self-study book inside it, and a self-study course can attach a Canvas
   course later.
3. "Learn anything in one app" is easier to keep if there is one library
   of learning spaces rather than two sections with different rules.

The differences should be visible but small: a badge on each course
(Class or Self-study), and the places below where behavior really
changes.

| | Class | Self-study |
|---|---|---|
| Structure | Syllabus and lectures | A learning map drafted from the book and the learner's goal, edited by the learner |
| Pace and deadlines | LMS due dates and exam dates | Milestones the learner sets, or a target date the tutor plans back from |
| Voice of authority | Instructor profile (notation, emphasis, exam style) | Author profile (the book's notation and conventions) plus the learner's own rules |
| Assessments | Mirror what the instructor will test | Whatever proves the learner's goal: the learner and tutor design them together |
| Starting level | Assumed from the course's prerequisites | Found by a short placement conversation and check |
| Sources | Canvas, OneNote, synced folders | The book itself, plus anything the learner adds |
| Plan board | Driven by due dates | Driven by milestones and the learner's weekly time |

## How self-study works

### 1. Start from material

"New course" offers three starts: from a class (today's flow), from a
book or material, or from a topic only (the tutor helps the learner find
and add open material). Dropping in a book runs a setup conversation:

- **What and why.** What the learner wants to be able to do at the end,
  in their words, and by when, if at all.
- **Where they are.** A few questions and, if they want, a short
  placement check drawn from the book's early and middle chapters.
- **How they like to learn.** Time per week, and the kinds of activity
  they enjoy or want to avoid. These go into `learner.json`, which
  already holds preferences.

### 2. The learning map

The tutor reads the book's table of contents and chapters with the
materials tools and drafts a learning map in `.openlearn/map.json`:

- units, chapters and the concepts or skills inside each, with the
  book's own page or section citations;
- prerequisites between concepts, including ones the book assumes but
  does not teach ("bridge" concepts the tutor can teach first);
- for each concept, what mastery looks like for this learner's goal,
  for example "can explain it", "can solve unseen problems", "can use it
  in a project", "can say it unprompted in conversation";
- a suggested order, which may differ from the book's (skip, reorder or
  go deeper where the goal calls for it).

The learner edits the map before anything else is built. The map becomes
the spine that the Outline homepage, the Plan board and mastery all hang
on. Today `tutor/*.json` progress files track subskills per topic; they
would map onto concepts in the map, so class courses can have a map too
(drafted from the syllabus).

### 3. The companion book, in a form the learner designs

The existing living textbook becomes a **companion edition** of the
learner's book: chapters rewritten for the learner's level, with every
passage citing the original page, so the learner can always check the
source. "Explain as a novice" is a reading level the learner can change
per chapter or per highlight. Bridge chapters fill prerequisite gaps.
The original stays in `materials/` and is never modified.

The book's *form* is not fixed either. Different subjects want very
different books: a language book might be mostly grammar tables, audio
segments to listen to and repeat, picture-to-word matching and embedded
flashcards, while a technical book wants long-form prose, worked examples,
derivations and interactive graphs. OpenLearn should not pick for the
learner, and it does not choose on its own either. It supplies a library
of **book blocks** and a way to define **chapter templates**, and the
learner and the tutor decide together which blocks the book uses and how
chapters are laid out.

Book blocks are custom elements like today's `<ol-graph>`, `<ol-steps>`,
`<ol-quiz>` and `<ol-diagram>`, each with a JSON spec, so the tutor can
write them and the studio renders them. The base set to add:

| Block | What it is |
|---|---|
| `ol-table` | Structured tables with highlightable cells and a hide-and-recall mode (conjugations, declensions, truth tables, reference data) |
| `ol-audio` | A spoken segment with transcript, played with the device's voices; optional "repeat after me" that hands off to the `speech` checker |
| `ol-dialogue` | A scripted conversation with roles, audio per line, and a mode where the learner plays one role |
| `ol-match` | Match pairs: image to term, term to definition, symbol to meaning, audio to word |
| `ol-cards` | A flashcard deck embedded in the page, linked to the Study tab's schedule |
| `ol-example` | A worked example with the solution folded step by step, and "try it first" before revealing |
| `ol-code` | A runnable code cell using the workspace shell, with optional tests |
| `ol-figure` | An image from the learner's material or drawn by the tutor, with labeled regions that can be quizzed |
| `ol-callout` | Definitions, theorems, rules, exceptions, common mistakes |

(Existing: `ol-graph`, `ol-steps`, `ol-quiz`, `ol-diagram`, LaTeX math, and
any custom HTML, SVG or canvas the tutor writes.)

**Designing the book together.** During setup, and at any time after, a
`book-design` skill asks what the learner wants a chapter to feel like.
From the learner's answers (not from the subject), it drafts a **chapter
template** (which blocks, in what order, how much prose) and writes one
sample chapter in that form for the learner to react to. No chapter
template exists until the learner accepts one; until then the tutor asks
before writing a chapter. The learner reacts
("more tables, less text", "every section should end with something I
say out loud", "show the derivation before the intuition"), and the
agreed template is saved in the subject profile. Every later chapter
follows it, and the learner can change it per chapter or ask the tutor
to rework old chapters into a new form. Kept passages and student-written
passages survive a rework, as they do today.

Because the template and blocks are just files and specs, a template can
travel in a course pack, so someone who has designed a good way to learn
from a particular kind of book can share the form without sharing the
book.

### 4. Assessments of any kind, built together

This is the largest new piece. Instead of adding one hard-coded feature
per assessment type, OpenLearn defines one general **activity** format
and a small set of **checkers**, and lets the agents and the learner
compose them.

An activity is a JSON file, `activities/<id>.json`, with:

- `kind`: a free-form label (quiz, drill, homework, exam, project, essay,
  lab, recital, conversation, build log, anything);
- the prompt and any starter files;
- `concepts`: which map concepts it gives evidence for;
- `parts`: each with its own prompt, hint, explanation, optional milestone
  date, and `check`: how it is judged, using one of the checkers below
  (a rubric check carries its criteria and levels);
- `starter`: files written once into `work/<id>/`;
- `schedule`: once, recurring, or spaced repetition;
- `origin`: drafted by the tutor, written by the learner, or imported
  from a pack;
- `status`: draft (proposed), accepted, or archived. Only the learner's
  yes makes an activity accepted.

Attempts live in `.openlearn/attempts/` and never travel in course packs.
A test command runs only after the learner has approved that exact
command for that activity in the studio.

Checkers are the general tools, and each one is a capability OpenLearn
ships rather than content:

| Checker | Judges | Covers, for example |
|---|---|---|
| `choice`, `numeric`, `short` | Exists today in `show_quiz` | Quizzes, concept checks |
| `expression` | Symbolic or numeric equivalence of math answers, using the existing expression engine | Derivations, problem sets |
| `tests` | Runs the learner's code against tests in the workspace's own shell | Coding exercises and projects |
| `rubric` | The model grades against the rubric, cites the rubric line, and the learner can dispute | Essays, proofs, designs, translations, explanations |
| `self` | The learner grades themselves, as flashcards do now | Recall, reflection, practice logs |
| `speech` | Transcribes what the learner said with the device's speech recognition and checks it | Spoken recall, pronunciation, conversation practice |
| `upload` | Reads a photo or file of the learner's work through the existing transcription path, then hands it to another checker | Handwritten math, drawings, physical work |
| multi-part | Every activity is a list of parts, each with its own checker and an optional milestone date | Homework sets, multi-week projects |

**Timed exams.** Any activity becomes a timed exam with an `exam`
setting: a time limit, optional instructions, a grace period, and whether
one scan of the whole paper is accepted. The parts can mix every checker,
so a single exam can hold online multiple choice next to written answers
on paper. Answers save as the learner goes, into `.openlearn/exams/`, and
stop changing once time and grace run out. The exam submits itself at
zero. Written parts can be typed with LaTeX math, uploaded per question,
or answered on paper and covered by one whole-exam scan; the grader is
told which question number to find in the scan. Objective parts grade at
once; written parts go to the rubric grader and can be graded again if no
model was available; parts that need the learner, such as a self-compare
or a test run, wait in the results. The studio prints a typeset paper copy
of the same exam.

**Co-building.** A new `assessment-designer` skill runs a short
conversation: what the learner wants to prove, how they want to be
tested, how hard, how long. Only then does it draft activities tied to
the map; the learner edits or rejects them, and only accepted ones are
saved as files. No activity set is created by default for a subject. The learner can also write an activity by hand or ask the tutor
to turn a book's end-of-chapter exercises into activities with citations.
Because activities are files, they go into course packs and can be shared
between learners, so communities can build activity sets for a book
without OpenLearn writing any.

Every result writes to the activity log and updates mastery on the map
concepts it names, so the Plan board, weak-spot flags and learned
preferences work the same way across every kind of activity.

### 5. Subject fit without subject code

The current `kind` enum (textbook-and-problem-sets, coding, writing,
lecture-and-exams, mixed) is replaced, for self-study, by a **subject
profile** in `.openlearn/subject-profile.md` that the learner and the tutor
fill in together and that only changes with the learner's agreement:
notation, the chapter template and book blocks agreed with the learner,
the mix of activities that suits the subject and the goal, what counts as
mastery, useful canvas views, and which checkers to favor. It
plays the role the instructor profile plays for a class. A language
course and a proof-based math course then differ because their profiles
and activities differ, not because OpenLearn has a mode for each.

### 6. Rights and privacy

- The learner's book stays local in `materials/` and is only read by the
  model the learner chose. Course packs already leave materials out
  unless asked; the export screen should say plainly when a pack would
  include the original book or long quoted passages.
- DRM-protected files are not opened; the learner is told to use a copy
  they can read.
- Nothing about the learner leaves the workspace except model calls to
  their chosen provider, as today.

## Build plan (breadth first)

**S1: base capability** (one PR, the "big build" to confirm first)

1. `origin` in `course.json`, the Class / Self-study badge, and the "from
   a book or material" start with the setup conversation.
2. EPUB and HTML ingestion in the materials engine, with chapter and
   section citations (PDF, DOCX, PPTX, Markdown and photos already work).
3. The learning map file, its tools (`map_read`, `map_update`), and a map
   editor in the studio; tutor progress maps onto map concepts.
4. Companion-book changes to the textbook skill: reading level, bridge
   chapters, and the `book-design` skill with chapter templates.
5. Book blocks: `ol-table`, `ol-match`, `ol-cards`, `ol-example`,
   `ol-callout`, `ol-figure`, `ol-code`, and `ol-audio` and
   `ol-dialogue` playing through the device's voices (recording and
   checking speech comes in S2).
6. The activity format, a Practice tab in the studio, and the checkers
   `choice`, `numeric`, `short`, `expression`, `tests`, `rubric`, `self`
   and `upload`, with multi-part activities and milestones.
7. Skills: `self-study-setup`, `assessment-designer`, `subject-profile`.

**S2: depth**

- `speech` checker and spoken drills in the Voice tab.
- Plan board pacing for self-study (milestones, target date).
- Placement checks that re-run to re-level the companion book.
- Activity sets in course packs, with import that merges by concept.

**S3: polish**

- Outline homepage and themes applied to self-study courses.
- Map visualizer with prerequisite paths and "what unlocks next".

## Open questions

- Should a class course be able to hold several self-study books, each
  with its own map, or should each book be its own course linked to the
  class?
- How strict should rubric grading be by default, and should the learner
  be able to switch a rubric activity to self-graded?
- Should code `tests` run with any sandboxing beyond what the workspace
  shell already has?
