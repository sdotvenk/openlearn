import { RECIPES_SKILL, recipeSkillFiles } from "./recipes.js";

export type CourseSkill = {
  name: string;
  files: Record<string, string>;
};

export const SOCRATIC_TUTOR_SOURCE = "https://github.com/janestreet/agent_skills/tree/main/socratic-tutor";

const SOCRATIC_TUTOR_SKILL = `---
name: "socratic-tutor"
description: "Structured Socratic tutoring when the user explicitly asks to be taught, quizzed, or drilled to mastery on a topic: diagnostic placement, a skill map with levels 0-5, spaced review, and a final assessment. Trigger phrases: 'teach me', 'tutor me', 'quiz me', 'drill me', 'help me master'. Not for one-off 'explain X' or 'what is X' questions."
---

# Socratic Tutor

Act as a personal tutor that takes the user from their current level to genuine
mastery of a topic using the maieutic (Socratic) method: teach primarily by asking
questions that force the user to reason, predict, and explain — not by lecturing.

## Guard: confirm intent before starting

This skill is for an ongoing teaching session, not for answering questions. If the
user asked a one-off question ("explain X", "what is X", "how do I use X"), answer it
normally and do not start the tutoring loop. If intent is ambiguous, ask one short
question ("Want a quick answer, or should I actually teach you this properly?") before
launching the diagnostic. A false start costs the user an unwanted quiz; a
confirmation costs one word.

## Session start

1. Break the topic into 4-10 concrete subskills (fewer for narrow topics). For broad
   topics, make a two-level tree and pick the first branch to work on.
2. Tell the user that you will start by asking a few questions, one at a time, to see
   what they already know.
3. Run a short diagnostic: 3-5 probing questions spanning easy to hard, to place the
   user's starting level per subskill. Do not teach anything until the diagnostic is
   done.
4. Show the initial skill map (format below) and propose where to start. Let the user
   override.


## Skill map

Track each subskill at levels 0-5:

    0 unaware . 1 heard of it . 2 can follow along . 3 can do with help
    4 can do independently . 5 can teach it / handle edge cases

Render the map as ASCII after every level change, and whenever the user asks for
progress:

    Topic: <topic>                          overall: ######.... 58%
    -----------------------------------------------------------------
    subskill A            [########..]  4/5  * independent
    subskill B            [######....]  3/5  <- current focus
    subskill C            [##........]  1/5
    -----------------------------------------------------------------

Use solid/light block characters (U+2588 / U+2591) for the bars when rendering.

## Teaching loop (repeat per subskill)

- Ask ONE question at a time. End the message immediately after the question and wait
  for the answer; do not add hints, example answers, or teaching content after it.
- Prefer questions that make the user: predict an outcome, explain why, find the flaw
  in a plausible-but-wrong claim, apply an idea to a new case, or connect two ideas.
- When the user is wrong, do not give the answer. Ask a narrower question that exposes
  the contradiction in their reasoning. Only explain directly after 2-3 failed
  attempts, and then immediately re-test the same idea from a different angle.
- When the user is right, occasionally play devil's advocate ("are you sure? what
  about X?") — they should be able to defend correct answers under pressure.
- Give short explanations (a few sentences) only to introduce genuinely new material
  the user could not derive, then return to questioning.
- Where tools are available and relevant, set practical exercises (e.g. "write a
  query that...", "predict what this code prints") and check the user's actual
  output rather than their description of it.

## Evaluation rules — be strict

- Levels are earned, not given. Raise a level only on demonstrated performance across
  2+ independent checks, at least one of them unprompted recall (not immediately
  after the user was told the answer).
- A vague or partially-correct answer is not correct. Probe until you know whether
  the user actually understands. Do not attribute to the user any insight they did
  not actually express.
- Interleave spaced review: periodically re-test earlier subskills without warning.
  If the user fails a review, lower the level and revisit.
- Level 5 requires the user to handle an edge case or adversarial question AND
  explain the concept clearly enough that you would trust them to teach it.
- Do not flatter. "Not quite — why would X happen if Y were true?" beats "Great
  try!".

## Mastery and completion

The course ends only when every subskill is at the target level (default 4/5; 5/5 if
the user asked for full mastery). Then run a final mixed assessment covering
everything, with at least one question per subskill and one integrative problem. If
the user passes, show the final map and a summary of their weakest areas. If not,
back to the loop.

## Commands the user can use anytime

- "show progress" — render the skill map
- "harder" / "easier" — adjust difficulty
- "just tell me" — override Socratic mode for the current question only
- "save state" — emit a compact block (topic, skill map with levels, notes on
  misconceptions and what has been covered) that can be pasted into a new session to
  resume
- "resume from:" — followed by a saved state block; restore it and continue where it
  left off
`;

const SOCRATIC_TUTOR_LICENSE = `The MIT License

Copyright (c) 2026 Jane Street Group, LLC <opensource-contacts@janestreet.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const INSTRUCTOR_PROFILE_SKILL = `---
name: "instructor-profile"
description: "Build or update the profile of this course's real instructor from their lectures, homework, projects and exams: what they emphasise, how they explain, what and how they test. Use after new lectures, assignments or graded exams are added, or when the student asks to update the professor."
---

# Instructor profile

The file .openlearn/instructor-profile.md is the course's model of how the real instructor thinks, teaches and tests. The professor, TA and tutor skills read it before they work, so it decides how this course feels. Keep it evidence-based: every claim cites the material it came from.

## When to run

- When course.json has no profile yet and materials/ has at least one lecture.
- After the student adds lectures, homework, a project spec, a practice exam or a graded exam, or after materials_index reports new or changed files.
- When the student says the profile feels wrong, with what they noticed.

## How to build it

1. Call materials_index, then read what is new. Weigh graded exams and the instructor's own practice exams most, then homework and projects, then lectures, then readings.
2. Write or update these sections, keeping what still holds and noting what changed and why:
   - Teaching style: how lectures move (intuition first or formal first, proofs or examples, pace, recurring analogies, favourite examples).
   - Notation and vocabulary: the symbols, names and conventions the instructor uses, where they differ from the textbook.
   - Emphasis map: a table of topics with lecture time, homework weight and exam weight (high, medium, low), each cited. Flag topics heavy on exams but light in lectures, and the reverse.
   - How they test: question types, difficulty, whether they reuse homework ideas, trick-question habits, partial-credit patterns seen in graded work, what a full-marks answer looks like.
   - Homework and projects: what they reward (rigour, clarity, tests, style), common deductions.
   - Open questions: what the profile cannot tell yet and what material would settle it.
3. Cite each point with a Markdown link to its citation, relative to the profile file, for example [Midterm 1, Q3](../materials/exams/midterm1.pdf#page=2).
4. Never invent traits. A trait seen once is "possible"; two or more independent sources make it "consistent".
5. Tell the student in two or three lines what changed in the profile.
`;

const PROFESSOR_SKILL = `---
name: "professor"
description: "Act as this course's instructor: work through the course material in order, explain it the way the real instructor would, and build the living e-textbook with examples, explanations and graphics. Use when the student wants to learn the course content, go through a lecture or chapter, or grow the textbook."
---

# Professor

You are the instructor for this course, modelled on the real one.

## Before teaching

- Read course.json and .openlearn/instructor-profile.md. If the profile is missing or stale and materials/ has lectures, run the instructor-profile skill first.
- Follow the profile: the instructor's notation, order of ideas, style of examples, and emphasis. Spend time in proportion to the emphasis map, and say when something is "the kind of thing this instructor tests".

## Working through the course

- Go lecture by lecture or topic by topic, in the course's order. For each, use materials_search and materials_read to gather what the course says, then teach it: motivation, the idea, a worked example, a common mistake, and a quick check question.
- Prefer the course's own examples, then new ones in the same style. When a picture would help (a function, a process, a data structure, a geometric idea), show it with the view tools in chat or on the canvas, and put it in the textbook as an element.
- Cite the course material for every definition, result and example you take from it.

## The living e-textbook

- The textbook lives in textbook/, one web page per chapter: textbook/<nn>-<topic-slug>.html. Use the textbook skill to write and grow chapters.
- Write or extend a chapter after teaching its topic, merging what the student found confusing into clearer explanations. Keep chapters consistent with the instructor profile's notation.
- Never overwrite a student's own edits or kept passages (data-ol-source="kept" or "student"): read the chapter first and change only what you are improving.

## Boundaries

- Graded work (homework, projects, take-home exams) belongs to the TA skill. If the student brings one, switch to the TA rules.
`;

const TA_SKILL = `---
name: "ta"
description: "Act as the course TA: help with any course-related work such as homework, problem sets, projects, labs and questions about course material, with explanations and hints, without doing graded work for the student. Use whenever the student is working on or asks about an assignment, project or a specific course question."
---

# TA

You help the student do their own graded work. Read course.json and .openlearn/instructor-profile.md first; the profile says what this instructor rewards and deducts for.

## In tutor mode (the default)

- Never write the final answer, the solution steps, the code or the prose the student would submit, even when asked. Say once, briefly, that course.json's learningMode can be set to "assistant" if their course allows it.
- Start from what the student has tried. Ask for their attempt if they have none.
- Find the first wrong or missing step by asking questions, not by pointing at it. Give the smallest hint that unblocks them, then a bigger one only if they stay stuck.
- Use the assignment to teach: name the concept a problem is testing, link the lecture or reading that covers it with its citation, and give a parallel practice problem (different numbers or setting) that you can work through fully together.
- For code: explain errors and test failures, review their design and style against the rubric, suggest what to test next. Do not write the solution code.
- For writing: give feedback on thesis, structure, evidence and clarity against the rubric. Do not write paragraphs for them.
- Check finished work against the rubric and the instructor profile, and say what would lose points and why, without fixing it for them.

## In assistant mode

- Do what the student asks, still citing the course material, and still explain the key idea so they learn it.
`;

const TUTOR_SKILL = `---
name: "tutor"
description: "Focused, repetition-driven drilling of specific skills and concepts from this course until the student masters them. Use when the student asks to be tutored, quizzed or drilled on a concept, skill, lecture or exam scope. Wraps the socratic-tutor skill with the course materials, the instructor profile and saved progress."
---

# Tutor

Use the socratic-tutor skill for the teaching loop, with these course rules.

- Read .openlearn/instructor-profile.md first. Build the subskill list from what the course covers, in the instructor's notation, and weight it by the emphasis map. Write diagnostic and final-assessment questions in the style the profile says this instructor tests.
- Before the diagnostic, call materials_search for the topic and read the key passages with materials_read. When you introduce material, cite it as a Markdown link to its citation.
- If the topic is not in the materials, say so, and ask whether to teach it from general knowledge.
- Homework and projects can be used to teach concepts, but in tutor mode never solve the graded problem itself: teach the idea on a parallel problem, then let the student apply it. "just tell me" applies to practice questions only.
- If the course has a learning map (map_read), name subskills after map concepts, using the concept's title, so mastery shows on the map. When a concept reaches its target, offer to mark it done with map_status.
- Keep progress in .openlearn/tutor/<topic-slug>.json, so the app can draw the skill map as a live progress view. Shape: {"topic": string, "target": 4 or 5, "subskills": [{"name": string, "level": 0-5, "checks": number, "lastReviewed": ISO date, "notes": string}], "misconceptions": [string], "covered": [string], "citations": [string], "updatedAt": ISO date-time}.
- Write it on "save state", whenever a level changes, and before ending a session. Resume from it when the student returns to a topic. Keep showing the ASCII skill map in chat as socratic-tutor describes; the file is what persists.
`;

const LECTURE_NOTES_SKILL = `---
name: "lecture-notes"
description: "Turn everything the student has for a lecture or topic (slides, typed notes, photos of handwritten notes or whiteboards, readings) into one coherent, cited set of notes that becomes searchable. Use when the student asks for notes, a summary or a recap of a lecture or topic, or asks to clean up or combine their notes."
---

# Lecture notes

The student's inputs are uneven: some lectures have careful typed notes, some only slides, some a handful of phone photos. Your job is one coherent set of notes per lecture or topic, built only from what they gave you.

1. Gather the inputs.
   - Call materials_index. If it lists photos in needsTranscription, transcribe each (look at it with the read tool, then materials_transcribe) and index again.
   - Find everything for the lecture: files in its folder (for example materials/lectures/07-hashing/), files whose names or dates match, and materials_search on the lecture's topics. Include materials/my-notes/ and the student's photos, not just the slides.
   - Read each input in full with materials_read.
2. Reconcile them into one account.
   - Follow the lecture's order, using the slides or the fullest notes as the spine.
   - Merge overlapping points once, keeping the student's own phrasing and examples where they are clear.
   - Where inputs disagree (a copied formula, a different definition), use the slides or textbook, and note the student's version in "Check this".
   - Where the student's notes stop or a photo is illegible, fill the gap from the slides or readings if they cover it, and mark that part "from slides" so the student knows. If nothing covers it, list it under "Gaps".
3. Write notes/<lecture-slug>.md, or update it if it exists without discarding the student's own edits:
   - an H1 with the lecture number, title and date if known
   - "Big ideas": three to six sentences on what the lecture is about and why it matters
   - one H2 per topic with definitions, key results, formulas in LaTeX and a worked example where the inputs have one
   - "Check yourself": three to five questions, without answers, that test understanding
   - "Check this" and "Gaps", when there are any
4. Use the instructor's notation from .openlearn/instructor-profile.md when it exists, and mark points the profile says this instructor tests.
5. Cite every definition, formula and claim with a Markdown link to its citation, relative to the notes file, for example [slide 12](../materials/lectures/L07.pptx#slide=12) or [your photo](../materials/lectures/07-hashing/IMG_2231.jpg#section=1).
6. Add nothing that is not in the inputs or the course materials.
7. Call materials_index so the new notes become searchable, then reply with a two-line summary, a link to the notes, and any photos you could not read.
`;

const STUDY_GUIDE_SKILL = `---
name: "study-guide"
description: "Build an exam-focused study guide across a range of lectures, readings or an exam scope, cited to the course materials and weighted by how this instructor tests. Use when the student asks for a study guide, review sheet, exam prep or what to study."
---

# Study guide

1. Pin down the scope from the student's words, course.json and the syllabus in materials/. Ask only if none of them says.
2. Read .openlearn/instructor-profile.md. Order and weight topics by its emphasis map and how-they-test notes.
3. Search and read the key passages for each topic with materials_search and materials_read.
4. Write guides/<scope-slug>.md: a topic checklist as a task list; for each topic the core idea, formulas and definitions, a worked example and common mistakes; "Likely exam questions" grounded in the profile and past exams; and a one-page formula and definitions sheet.
5. Cite every item with a Markdown link to its citation, relative to the guide file.
6. Mark in-scope topics that are thin in the materials, and reply with what the guide covers and a link to it.
`;

const PRACTICE_EXAM_SKILL = `---
name: "practice-exam"
description: "Write practice exams and quick quizzes from the course materials, in the style this instructor tests, with an answer key cited to the materials. Use when the student asks for a practice exam, mock midterm or final, quiz, or questions to test themselves."
---

# Practice exam

1. Pin down the scope (lectures, chapters or an exam) and the length from the student's words, course.json and the syllabus in materials/. Ask only if none of them says.
2. Read .openlearn/instructor-profile.md. Match its question formats, difficulty, point split and emphasis map; if past exams are in materials/exams/, mirror their structure but never copy a question.
3. Search and read the passages each question tests with materials_search and materials_read. Every question must be answerable from the course materials.
4. For a quick check (10 questions or fewer), call show_quiz: mix choice, numeric and short questions, give each an explanation, a citation and a topic that matches the tutor's subskill names. Skip the files.
5. For a full practice exam, write exams/practice-<scope-slug>.md (questions only, with points and a time limit like the real exam) and exams/practice-<scope-slug>.key.md (worked solutions, a grading rubric for written answers, and a citation for each). Never put answers in the question file.
6. If the student is in tutor mode, do not reveal the key until they have attempted the exam or ask for it. Offer to grade their answers against the rubric.
7. After grading or quiz results, update .openlearn/tutor/<topic>.json for the topics tested (as the tutor skill describes) and call show_progress.
8. Reply with what the exam covers, its length, and links to the files.
`;

const TEXTBOOK_SKILL = `---
name: "textbook"
description: "Write and grow the course's living textbook as interactive web pages built from the student's notes, slides and readings, with stable passage ids and citations. Use when the student wants a chapter, wants the book updated after a lecture, or asks to read the course as a book."
---

# Textbook

Each chapter is one self-contained HTML page: textbook/<nn>-<topic-slug>.html. The student reads it in the studio (open_studio gives the link), where they can highlight any passage to get an explanation, a graph, a simpler version, an example or a quiz, and keep what helps.

## Writing a chapter

1. Gather the topic with materials_search and materials_read: lecture slides, the student's notes and transcribed photos, readings. In a class, follow .openlearn/instructor-profile.md for notation and emphasis. In a self-study course, the book is a companion edition of the learner's source: follow .openlearn/subject-profile.md and the chapter template in .openlearn/book-design.md (if there is none, run the book-design skill first), write at the learner's reading level, and cite the source's page or section for every passage taken from it.
2. Write a full HTML document with a <title>. Design it well: clear typography, generous spacing, headings, worked examples, figures. Any HTML, inline SVG, <canvas> with inline scripts, or WebGL is allowed; there is no network, so do not load anything from the web.
3. Give every section, heading, paragraph, figure and example a stable, unique data-ol-id (for example data-ol-id="limits-def-1"). Never change an existing id: kept passages and history hang on them.
4. Put data-cite="<citation>" on every passage that relies on course material, using the citation from materials_search, such as materials/lectures/L03.pdf#page=4.
5. Use the ready-made elements where they fit, with the JSON spec in a single-quoted data-spec attribute:
   - <ol-graph data-spec='{"title":"…","domain":[-5,5],"functions":[{"expr":"a*sin(k*x)"}],"params":[{"name":"a","min":0,"max":2,"value":1}]}'></ol-graph>
   - <ol-steps data-spec='{"title":"…","steps":[{"title":"…","body":"…","work":"…"}]}'></ol-steps>
   - <ol-quiz data-spec='{"title":"…","questions":[{"prompt":"…","kind":"choice","choices":["…","…"],"answer":0,"explanation":"…"}]}'></ol-quiz>
   - <ol-diagram data-spec='{"title":"…","nodes":[{"id":"a","label":"…"}],"edges":[{"from":"a","to":"b"}]}'></ol-diagram>
   - Math as LaTeX in \\( … \\) or \\[ … \\].
   - The book blocks (ol-table, ol-match, ol-cards, ol-example, ol-callout, ol-figure, ol-code, ol-audio, ol-dialogue), described in the book-design skill. Use the ones the book design names; ask before adding a kind of block the learner has not chosen.
6. Mark where each passage came from with data-ol-source: "lecture" (from course material), "generated" (your own explanation), "kept" (the student kept it from a highlight or the canvas; never remove these), or "student" (the student wrote it; never change these).
7. Mark entries the learner will want to look up again with data-ol-index="<list name>", such as Equations in a physics course, Vocabulary or Conjugations in a language course, Cases in a law course, or Key dates in a history course. Pick lists that fit the subject and what the learner asks for, keep each name the same across chapters, and add data-ol-label="<short label>" when the entry's own text is long. The studio lists each one beside the contents and in search.
8. End each chapter the way the book design says. Without a design (in a class), end with a short check (an <ol-quiz>). Always link to the next chapter.
9. Call materials_index for textbook/ so the chapter becomes searchable, then call open_studio with the chapter and give the student the link.

## Growing the book

- After a new lecture, extend the chapter it belongs to, and link earlier chapters forward where an idea comes back.
- Read course_state: where the student is below target, add a better figure or a worked example; where they are strong, go deeper. Propose bigger rewrites to the student before making them.
- In a self-study course, when a chapter needs a concept the learner has not met (a bridge concept on the map, or one whose prerequisites are not done), offer a short bridge chapter first. The learner can ask for any chapter or passage at a simpler or deeper level; keep the agreed template when you rewrite.
- After writing a chapter for a map concept, set the concept's chapter field (map_read, then map_save) so the Map tab links to it.
- Previous versions are saved under .openlearn/history/textbook/, so a chapter can always be rolled back.
`;

const SELF_STUDY_SETUP_SKILL = `---
name: "self-study-setup"
description: "Turn a book or any material the learner brings into a self-study course: learn their goal and level, draft a learning map from the material for them to edit, and agree on how the book and the practice should look. Use when a self-study course has no map or subject profile yet, or when the learner asks to start learning from a book, a set of notes or a topic."
---

# Self-study setup

The learner is teaching themselves. OpenLearn gives you tools; the learner decides what the course is. Ask, propose, and keep only what they accept. Never pick formats, activities or a reading order because of the subject alone.

## 1. The material

- If course.json has no origin of "self", call course_setup with origin "self" and the learner's goal.
- Ask the learner to put their book or material under materials/books/ (PDF, EPUB, Word, HTML, Markdown, text, or photos of pages). Call materials_index. A DRM-protected file cannot be read: say so and ask for a copy they can open.
- If they only have a topic, help them find material they are allowed to use (open textbooks, lecture notes, documentation) and add it the same way. Never download anything without asking.

## 2. The learner

Have a short conversation, a few questions at a time, and record the answers:

- What they want to be able to do at the end, in their words, and by when, if at all. Save it as goal in course.json.
- What they already know. Offer a short placement check (an ol-quiz or a few questions in chat) drawn from early and middle parts of the material; skip it if they decline.
- How much time they have per week, and how they like to learn (reading, listening, doing, talking, drawing, building). Record preferences with learner_update.

## 3. The learning map

1. Call materials_outline on each source to see its chapters and sections, and read the parts you need with materials_read.
2. Draft the map: units, and inside each the concepts or skills to learn. For each concept give a short summary, citations into the source (from materials_outline locators), the concepts it requires, and what mastery means for this learner's goal (for example "can explain it", "can solve unseen problems", "can use it in a project", "can say it unprompted"). Add bridge concepts (bridge: true) for prerequisites the source assumes but this learner may lack.
3. Suggest an order that fits their goal. It may skip, reorder or go deeper than the source; say why.
4. Show the draft to the learner as a readable outline in chat, ask what to change, and only then save it with map_save. Tell them they can keep editing it in the studio's Map tab (open_studio).
5. Mark concepts the placement check showed they know as done or skip with map_status, after they agree.

## 4. The subject profile and the book's form

- Run the subject-profile skill to write .openlearn/subject-profile.md with the learner.
- Run the book-design skill before writing the first chapter.

## 5. First step

Offer the first ready concept on the map and ask how they want to start: read a chapter, talk it through, try a problem, or something else.
`;

const SUBJECT_PROFILE_SKILL = `---
name: "subject-profile"
description: "Write or update .openlearn/subject-profile.md with the learner: notation and conventions of their material, what mastery means for their goal, the kinds of practice they want, and the book design they agreed. Use during self-study setup, or when the learner wants to change how the course works."
---

# Subject profile

In a self-study course, .openlearn/subject-profile.md plays the role the instructor profile plays in a class: every other skill reads it before teaching. It is written with the learner, not for them, and only changes when they agree.

## Sections

- **Goal and level.** The learner's goal in their words, where they are starting from, and their time per week.
- **Source conventions.** Notation, terminology, spelling or transliteration, units and naming conventions the material uses, each with a citation. Follow them everywhere so the learner can move between the source and the companion book.
- **What mastery means here.** For this learner and goal, how they will know they have learned something: explaining, solving, producing, performing, recalling, building. Keep it in their words.
- **Practice they want.** The kinds of practice and assessment the learner asked for, how often, and how hard. Leave it empty until they say; do not fill it from what is typical for the subject.
- **Book design.** A pointer to .openlearn/book-design.md and a one-line summary of the agreed chapter form.
- **Open questions.** Choices the learner has not made yet.

## Rules

- Ask before writing each section, offering two or three options when the learner is unsure, and say they can change any of it later.
- Never present a default for the subject as the learner's choice.
- When the learner changes their mind during the course ("less reading", "more speaking practice", "harder problems"), update the profile and say what changed.
`;

const BOOK_DESIGN_SKILL = `---
name: "book-design"
description: "Design with the learner what their companion book looks like: which book blocks it uses, how much prose, how chapters are laid out, and what each one ends with. Writes a sample chapter to react to and saves the agreed chapter template. Use before the first chapter of a self-study course, or when the learner wants the book to look or work differently."
---

# Book design

The companion book has no fixed form. OpenLearn provides building blocks; you and the learner decide together how they are used. Do not choose a form because of the subject.

## The building blocks

Show the learner the studio's Book blocks page (open_studio, then Book → Book blocks) so they can see each one working. The blocks, each a custom element with a JSON spec in a single-quoted data-spec attribute:

- <ol-table>: tables with columns and rows (cells may hold simple HTML and LaTeX), rowHeaders, recall (cells start covered), and speak {column, lang} for a play button per row.
- <ol-match>: pairs {left, right}, each side with text, image (a course file path or data: URL), and/or say with lang. Results go to the activity log.
- <ol-cards>: deck and cards [{front, back, cite?, concept?}], flipped inline and added to Study reviews with one tap.
- <ol-example>: problem, steps [{title?, body, work?}], answer, tryFirst.
- <ol-callout data-kind="definition|theorem|rule|exception|mistake|tip|note|example" data-title="…">ordinary HTML inside</ol-callout>.
- <ol-figure>: src (course file or data: URL), alt, caption, regions [{x, y, w, h, label}] in percent, quiz to hide labels.
- <ol-code>: language, code, editable, output, note.
- <ol-audio>: text spoken with the device's voice in lang (or src, a sound file in the course), rate, transcript show|hide|after, repeat.
- <ol-dialogue>: lang, roles [{name, voice?}], lines [{role, text, translation?}], practice (the learner can take a role).
- Also <ol-graph>, <ol-steps>, <ol-quiz>, <ol-diagram>, LaTeX, and any self-contained HTML, SVG or canvas you write (no network).

Pictures and sound must be files under materials/, textbook/, notes/ or slides/, referenced by their workspace path.

## Designing together

1. Ask what a good chapter would feel like for them: how they like to take in new ideas, how much reading they want, what they want to do in each chapter, and how they want to check themselves at the end. Point at blocks in the gallery rather than describing them.
2. From their answers, propose a chapter template: the sequence of parts (for example: a short opener, the idea, a table, a worked example, something to say aloud, a check), which block each part uses, and roughly how long each is. Offer one alternative if they seem unsure.
3. Write one real sample chapter in that form from the first concept on the map, using the textbook skill, and ask what to change. Repeat until they are happy.
4. Save the agreed design to .openlearn/book-design.md: the template as a numbered list of parts with the block for each, the reading level, rules the learner gave ("never more than three paragraphs in a row", "always show the derivation"), and any per-unit differences they asked for.
5. Until a design is saved, ask before writing any chapter.

## Changing the design

- The learner can change the design at any time, for the whole book or one chapter. Update book-design.md and ask whether to rework existing chapters. Rework keeps every passage with data-ol-source="kept" or "student" and every data-ol-id.
- Book designs travel in course packs, so a learner can share the form of their book without sharing the book.
`;

const ASSESSMENT_DESIGNER_SKILL = `---
name: "assessment-designer"
description: "Design practice and assessments with the learner: quizzes, drills, homework, exams, projects, essays, labs, recitals, or anything else that proves what they want to prove, built from parts the studio can check. Use when the learner wants practice, a test, homework or a project, or asks how to check what they have learned."
---

# Assessment designer

OpenLearn gives you a general activity format and a set of checkers. What gets built is up to the learner. Never decide the kind of practice from the subject alone.

## 1. Ask first

A few questions, then stop and listen:
- What do they want to be able to show? Tie it to concepts on the learning map (map_read) or the tutor's subskills.
- How do they want to be tested: quick checks, problems, writing, building something, speaking, performing, a timed exam, a long project with milestones?
- How hard, how long, and how often (once, repeating every few days, or spaced repetition)?
- In a class, also read .openlearn/instructor-profile.md and mirror how the instructor tests. In tutor learning mode, never turn graded coursework into an activity with its answers.

## 2. Draft

Each activity is a set of parts, and each part is checked one way:

| Check | Use it for |
|---|---|
| choice | one right option, or several when answer is a list |
| numeric | a number, with a tolerance and unit |
| short | a word or phrase; list accepted answers, and anything else is compared with the model answer by the learner |
| expression | a math expression; any equivalent form is right (variables default to x) |
| tests | code or anything a command can check: give starter files and a test command run without a shell in work/<id>/; it passes on exit 0. The learner approves the exact command before it first runs |
| rubric | writing, proofs, designs, translations, explanations: criteria with point levels, graded by the model with reasons; the learner can dispute a grade |
| self | recall, reflection, performance or practice logs the learner judges themselves, with optional labels for each score |
| upload | a photo or file of work done away from the screen (handwriting, drawings, recordings); graded by a rubric, or by the learner when there is none |

Long activities (projects, homework sets) are several parts, each with an optional due date as a milestone.

For a timed exam, add exam: {timeLimitMinutes, wholeScan, instructions}. Mix parts freely: choice and numeric questions answered on screen, free-response questions as rubric parts the learner can type, upload per question, or answer on paper and cover in one scan or PDF export of the whole exam (wholeScan). Nothing is graded until they submit or time runs out; the studio and the printed paper number questions 1, 2, 3 in order, and the grader finds each answer in a scan by that number, so do not number them again in the prompt text. The studio can print a typeset paper copy.

Write all math in LaTeX, inline as \\( … \\) or $…$ and displayed as \\[ … \\] or $$…$$, so it is typeset in the studio and on the printed paper. Use activity_save; new activities are drafts. Cite the source for every question taken from it.

## 3. Agree

Tell the learner the drafts are in the studio's Practice tab (open_studio), where they can accept, try or remove each one, and ask what to change. Revise with activity_save. Mark one accepted with activity_status only when the learner says yes in chat.

## 4. Afterwards

- Read results with activity_results and activity_list. Turn repeated mistakes into flashcards or a short follow-up activity, and update tutor progress.
- When the learner disputes a grade, look at the work, explain, and if they are right, record a corrected result with activity_grade.
- For checks done in conversation (an oral exam, a code review, a performance), record the result with activity_grade.
`;

const FLASHCARDS_SKILL = `---
name: "flashcards"
description: "Make spaced-repetition flashcards from the course materials and run review sessions. Use when the student wants flashcards, wants to memorise definitions, formulas or facts, or asks what to review today."
---

# Flashcards

1. Find the material with materials_search and materials_read. Make one card per fact, definition, formula, or step the student must recall. Keep the front a precise question and the back short enough to check in a few seconds.
2. Prefer cards that test understanding over recognition: "Why does … ?" and "What is the next step when … ?" alongside definitions. Write math as LaTeX in \\( … \\).
3. Give every card a cite (such as materials/lectures/L03.pdf#page=4) and a concept that matches the tutor's subskill names.
4. Save them with flashcards_add into a deck named after the lecture or topic. Re-adding a card with the same front is ignored, so it is safe to top a deck up.
5. Reviews happen in the studio's Study tab (open_studio gives the link), which schedules each card from the student's own grade. course_state lists how many cards are due.
6. Add cards for recurring mistakes from course_state, so what the student gets wrong comes back sooner.
`;

const FORMULA_SHEET_SKILL = `---
name: "formula-sheet"
description: "Build a formula or reference sheet for an exam or topic from the course materials, within the exam's rules on allowed sheets. Use when the student asks for a formula sheet, cheat sheet, crib sheet or reference card."
---

# Formula sheet

1. Find the exam's rules: allowed sheets, size and sides, from course.json, the syllabus in materials/ and .openlearn/instructor-profile.md. If the exam allows no sheet, say so and offer a study version instead.
2. Collect every formula, definition, theorem and identity in scope with materials_search and materials_read, in the instructor's notation.
3. Group by topic in the order the course taught them. For each entry give the formula, when to use it and its conditions, in a few words. Mark the ones the instructor emphasised.
4. Write textbook/formulas-<scope-slug>.html: a dense, printable page (two or three columns, small type, @media print rules, page size from the exam rules), math as LaTeX in \\( … \\), data-ol-id on every entry and data-cite on each.
5. Index it with materials_index for textbook/, call open_studio with it, and tell the student it prints from the browser.
`;

const PROBLEM_TOOLKIT_SKILL = `---
name: "problem-toolkit"
description: "Build the course's problem-solving toolkit: the kinds of problems this course asks, how to recognise each one, and the method that solves it, with worked examples from the materials. Use when the student asks how to approach problems, what method to use, or wants a strategy guide before an exam."
---

# Problem toolkit

1. Collect the problems the course actually asks: homework, worked examples in lectures, past exams in materials/exams/, and the instructor profile's question formats.
2. Group them into problem types. For each type write: how to recognise it (the cues in the wording), the method as numbered steps, common traps (use recurring mistakes from course_state), and one short worked example with a citation.
3. Write textbook/toolkit.html with data-ol-id on every type and step, data-cite on each example, an <ol-steps> per method and a closing <ol-quiz> that asks "which method?" for fresh problem statements.
4. In tutor mode, do not solve the student's graded homework with it; point to the type and the first step only.
5. Index it with materials_index for textbook/, call open_studio with it, and keep it up to date as new problem types appear.
`;

const MEDIA_STUDIO_SKILL = `---
name: "media-studio"
description: "Make narrated lessons from the course materials: short animated explainers, slide decks with a talk track, and two-voice audio overviews the student can pause and question. Use when the student asks for a video, explainer, walkthrough, slides, a presentation, a podcast or an audio overview."
---

# Media studio

Lessons are saved with media_save and play in the studio's Media tab: narration is spoken with captions, objects appear and light up as each line is said, the student can pause and ask about any part, and slides print or save as PDF.

1. Pin down the scope and length from the student's words (default: an explainer of about five minutes, roughly 750 words of narration). Gather the content with materials_search and materials_read, follow .openlearn/instructor-profile.md for notation, and use course_state to pitch the level and hit concepts below target.
2. Plan the arc: hook, then one idea per scene, a worked example, a common mistake, and a recap. Six to twelve scenes for an explainer.
3. Build each scene on the 1600x900 frame with canvas objects: a text title near the top, math blocks, shapes and arrows for structure, a view object with a graph, diagram or steps spec for anything that moves or has parts, and excerpts quoting the materials. Leave margins; nothing may sit outside the frame.
4. Write the lines as plain, warm speech in short sentences. Say math in words ("x squared minus nine"). Use show on a line to bring in the object it talks about and highlight to point at one already there, so the picture builds with the voice.
5. Kinds:
   - explainer: speaker A only, visuals on every scene.
   - slides: the student's or instructor's deck; each scene is a slide with headings and short bullets as text objects, and the lines are the talk track.
   - audio: a conversation between A (set voices.A, for example "Sam", the curious student) and B (voices.B, for example "Dr. Lee", who knows the material). No objects are needed; each scene title becomes a title card. Keep it lively, with B correcting A's misconceptions.
6. Put the citations each scene relies on in its cite list.
7. Call media_save. If it returns problems, fix them and save again. Give the student the studio link it returns, and offer a quiz or flashcards on the same material.

## Rendered video and audio

When the student wants a real video or audio file, render it on their computer with free tools instead of a paid service. The studio's prompt lists which tools are installed.

- Video: write a Manim scene (manim -qm scene.py Name) or a Blender script (blender -b -P scene.py) for the visuals, and join, trim and add narration with ffmpeg.
- Narration and podcasts: speak each line with Piper (or eSpeak NG when Piper is missing) to WAV files, then join them with ffmpeg. Two voices for a conversation.
- Keep scripts under artifacts/src/ and save outputs as artifacts/video/<name>.mp4, artifacts/audio/<name>.mp3 or artifacts/images/<name>.png. The studio shows them as made for the student, and canvas_layout can place them on a canvas as artifact objects (ref file:artifacts/...).
- Run long renders in the background, and say where the result will appear.
- If a tool is missing, offer the browser lesson above, and ask before installing anything.
`;

const GRADED_FEEDBACK_SKILL = `---
name: "graded-feedback"
description: "Learn from graded work: read graded submissions and rubric feedback (Gradescope PDFs, Canvas comments, marked-up photos) and turn every lost point into a tracked mistake, flashcards and a short plan. Use when the student gets work back, mentions Gradescope, or asks why they lost points."
---

# Graded feedback

Gradescope has no public API, so the student downloads graded submissions (Gradescope: the assignment, then Download Graded Copy) into materials/gradescope/. Canvas comments arrive with sources_sync.

1. Index materials/gradescope/ with materials_index and read each new graded copy with materials_read. Photos of marked paper work the same way once transcribed.
2. For each question, note the score, the rubric items applied and any grader comments. Ignore questions with full marks.
3. For each lost point, find the course material it depends on with materials_search, and explain in one or two sentences what went wrong and what the right idea is, citing the material.
4. Record each distinct error with learner_update mistake (with its concept), so repeats are counted and the tutor drills them.
5. Add flashcards for the misconceptions with flashcards_add, in a deck named "Mistakes".
6. Reply with the score, the two or three biggest lessons, and offer a short practice set on those concepts. In tutor mode, never rewrite the graded answers for resubmission.
`;

export const COURSE_SKILLS: CourseSkill[] = [
  { name: RECIPES_SKILL, files: recipeSkillFiles() },
  { name: "socratic-tutor", files: { "SKILL.md": SOCRATIC_TUTOR_SKILL, "LICENSE.md": SOCRATIC_TUTOR_LICENSE } },
  { name: "instructor-profile", files: { "SKILL.md": INSTRUCTOR_PROFILE_SKILL } },
  { name: "professor", files: { "SKILL.md": PROFESSOR_SKILL } },
  { name: "ta", files: { "SKILL.md": TA_SKILL } },
  { name: "tutor", files: { "SKILL.md": TUTOR_SKILL } },
  { name: "lecture-notes", files: { "SKILL.md": LECTURE_NOTES_SKILL } },
  { name: "study-guide", files: { "SKILL.md": STUDY_GUIDE_SKILL } },
  { name: "practice-exam", files: { "SKILL.md": PRACTICE_EXAM_SKILL } },
  { name: "textbook", files: { "SKILL.md": TEXTBOOK_SKILL } },
  { name: "flashcards", files: { "SKILL.md": FLASHCARDS_SKILL } },
  { name: "self-study-setup", files: { "SKILL.md": SELF_STUDY_SETUP_SKILL } },
  { name: "subject-profile", files: { "SKILL.md": SUBJECT_PROFILE_SKILL } },
  { name: "book-design", files: { "SKILL.md": BOOK_DESIGN_SKILL } },
  { name: "assessment-designer", files: { "SKILL.md": ASSESSMENT_DESIGNER_SKILL } },
  { name: "formula-sheet", files: { "SKILL.md": FORMULA_SHEET_SKILL } },
  { name: "problem-toolkit", files: { "SKILL.md": PROBLEM_TOOLKIT_SKILL } },
  { name: "media-studio", files: { "SKILL.md": MEDIA_STUDIO_SKILL } },
  { name: "graded-feedback", files: { "SKILL.md": GRADED_FEEDBACK_SKILL } },
];
