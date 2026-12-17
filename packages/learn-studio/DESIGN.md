# Studio design rules

These rules apply to the learn studio and follow the repository's `DESIGN.md`. Where the two conflict, the studio concept wins, and the PR says so.

- **No explanatory subtext.** Never add text that explains a button, a gesture or an interaction. Show only information that is relevant: state, values, dates, sources.
- **Fewer controls.** Prefer one icon that opens a popover over a row of buttons. Labels live in tooltips and accessible names, and the active item may show its label.
- **Aligned.** Buttons in a row share a height and a baseline. Icon buttons are square or round, and every control in a group uses the same radius.
- **Controls apart, content continuous.** Chrome (the switcher, tool icons, sheet headers) sits on the board and is clearly separated from content. The page, the canvas and apps are continuous surfaces with no inner boxes.
- **Fits the screen.** Content scales to its container: the canvas fits its width, panels resize, and nothing is clipped at any width down to a phone.
- **Continuity.** You can always get back where you were in one step. The book collapses to a strip beside the canvas and comes back with one click, and pop-ups keep the page underneath.
- **The sandbox is the product.** Anything the tutor makes (apps, documents, practice, lessons) appears where it belongs: apps made while reading are anchored to that passage, and the rest go on the canvas. Drafts pop up to keep or dismiss, and kept items can be changed or deleted later.
- **Everything is findable.** One search covers chapters, sections, the lists the book marks, the text, the original course files and apps. Every place in the book has a number and a path shown above the page, and the original lectures are one step away from the passage that uses them.
- **Chat is a place, not a widget.** Chat starts small next to its button, grows as the conversation grows, and becomes a full tab. It always offers the way back to where you were.
- **General by default.** The studio never assumes a subject. Lists such as equations, vocabulary or cases come from the course (data-ol-index), chosen by the learner and their agent, and appear as lenses on the map and in search, not as fixed panels.
- **Tools appear when the course has the work.** The Code tab shows only when the course has projects under work/. Selected code goes to the tutor with its file and lines, and running a project's tests asks once before any command runs.
- **One dock in the adaptive layout.** The adaptive layout has no header: the course menu, what is open and the one ask box live in a dock at the bottom. Chat replies appear above it, and there is never a second input.
- **The canvas is the board.** In the adaptive layout, objects sit on the board as cards with their names. When the agent moves something, it animates, leaves a brief outline of where it was and says what changed in one line.
- **Ask about anything you can point at.** Selecting a canvas object, or any element an app marks with data-ol-id, asks about that exact thing.
- **Sources are the truth.** A concept that no source backs is shown dashed, and the tutor says so.
- **Voice makes things you can talk to.** When a spoken question is better answered by something to see, the tutor builds an app that opens full screen in Voice. Apps declare what can be said to them; those commands run the moment they are heard, and only the rest goes to the tutor, which can drive the app and point at parts of it while it speaks. Voice never adds on-screen instructions: the tutor says what to try.
