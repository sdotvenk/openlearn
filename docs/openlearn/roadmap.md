# OpenLearn roadmap

Planned work on top of the first milestone (course workspaces, living
textbook, tutor canvas, voice, study tools, media studio, sources and
course packs). Mockups live in the "OpenLearn UI concepts" design canvas.

## Planned

### Self-learning: any book into a course

Turn a book or any material into an interactive course, with the learner
and the agents co-designing the companion book's form and building
assessments of any kind. Courses and self-learning share one interface:
`course.json` gains an `origin` (Class or Self-study), and only structure,
pacing, authority and starting level differ. OpenLearn ships the tools,
never per-subject formats chosen for the learner.

- Base (S1): self-study start from a book, EPUB and HTML ingestion, a
  learning map with prerequisites, a companion book with reading levels
  and learner-designed chapter templates, new book blocks (tables,
  matching, embedded cards, worked examples, code cells, audio,
  dialogues), a general activity format with pluggable checkers
  (expression, tests, rubric, self, upload, multi-part with milestones), and the
  setup, book-design and assessment-designer skills.
- Depth (S2): speech checking and spoken drills, Plan board pacing for
  self-study, placement re-checks, activity sets in course packs.
- Polish (S3): Outline homepage and themes for self-study, a map
  visualizer.

Design: [self-learning.md](self-learning.md).

### Course plan board (Kanban)

A board the tutor fills with recommended study actions, so the week's
workload is visible and manageable.

**Inputs**

- Canvas LMS: assignment and quiz due dates, announcements, the course
  calendar.
- The syllabus: lecture dates, exam dates, which chapters each lecture and
  exam covers.
- Mastery: check and flashcard results per chapter and skill, plus "weak
  spot" flags.
- The student's available time, set per day.

**Card types**

Read a textbook chapter or section, review lecture notes, practice
problems, homework, practice exam, flashcards, listen to a recap.
Each card has a course, a type, an estimate in minutes, a due date if it
has one, and a one-line reason ("Quiz Thu covers Ch. 16", "weakest skill,
1 of 5"). Cards link to the place they open (Book, Study, Media).

**Columns**

1. **Suggested.** The tutor's picks, ranked by due date and weakness. The
   student can accept a card (it moves to This week) or dismiss it.
2. **This week.** Accepted work. The week strip above the board follows
   this column.
3. **Doing.** Started work, with the student's place saved.
4. **Done.** Finished work, whose results update mastery and the next
   suggestions.

Cards can be dragged between columns and reordered within one.

**Week strip**

One row per day of the week showing lectures, quizzes, exams and due
dates. Under each day is a load bar: planned study time against the time
available. Amber means close to full and coral means overloaded. When a
day is overloaded, the tutor suggests moving a card to an earlier day.

**Single course and all courses**

- One course: the board for the current course workspace.
- All courses: cards from every integrated course on one board. Each card
  shows its course color. Similar small tasks are condensed into one card,
  for example one flashcard session covering three decks due the same
  day, with a breakdown per course. The week strip and load bars combine
  every course.

**Open questions**

- Whether accepted cards should create calendar events.
- How far ahead the tutor plans (this week only, or up to the next exam).
- Whether to suggest by default, or only when the student asks.

Mockup: Round 7, "Plan · course board".

### Outline homepage

The course home shows the course as a sideways tree: units branch from a
spine and chapters are readable rows with state, a status chip and a
mastery bar. Clicking a chapter updates a side panel and does not navigate
away. Finished units fold away automatically in long courses. A "Needs
work" order lists started chapters weakest first. Mockup and spec: Round 7.

### Themes and automatic dark mode

Preset and custom palettes (board, accent, unit colors, type pairing),
per course or for all courses. Appearance can be Light, Dark or Auto.
Auto shifts gradually from day to night around sunset. Mockup: Round 4,
"Theme studio".

## Parked

- Shelf view of the course map (chapters as book spines), as a possible
  second view of the Outline data. Mockup: Round 6.
