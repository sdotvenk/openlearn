import katex from "katex"

export function renderMath(root: ParentNode) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const targets: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text && /\\\(|\\\[/.test(node.data) && !node.parentElement?.closest("script,style,textarea,code,pre,.katex")) targets.push(node)
  }
  for (const node of targets) {
    const parts = node.data.split(/(\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/)
    const fragment = document.createDocumentFragment()
    for (const part of parts) {
      const display = part.startsWith("\\[")
      if (part.startsWith("\\(") || display) {
        const holder = document.createElement(display ? "div" : "span")
        katex.render(part.slice(2, -2), holder, { displayMode: display, throwOnError: false })
        fragment.append(holder)
      } else if (part) {
        fragment.append(part)
      }
    }
    node.replaceWith(fragment)
  }
}
