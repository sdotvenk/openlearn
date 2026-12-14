import katex from "katex"

const BRACKETS = /(\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/
const WITH_DOLLARS = /(\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\$\$[\s\S]+?\$\$|(?<![\\$\w])\$(?=[^\s$])[^$\n]+?(?<=[^\s\\$])\$(?![\w$]))/

function delimiters(part: string): { tex: string; display: boolean } | null {
  if (part.startsWith("\\(")) return { tex: part.slice(2, -2), display: false }
  if (part.startsWith("\\[")) return { tex: part.slice(2, -2), display: true }
  if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) return { tex: part.slice(2, -2), display: true }
  if (part.startsWith("$") && part.endsWith("$") && part.length > 2) return { tex: part.slice(1, -1), display: false }
  return null
}

export function renderMath(root: ParentNode, options: { dollars?: boolean } = {}) {
  const pattern = options.dollars ? WITH_DOLLARS : BRACKETS
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const targets: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text && pattern.test(node.data) && !node.parentElement?.closest("script,style,textarea,code,pre,.katex")) targets.push(node)
  }
  for (const node of targets) {
    const parts = node.data.split(new RegExp(pattern.source, "g"))
    const fragment = document.createDocumentFragment()
    for (const [index, part] of parts.entries()) {
      const math = index % 2 === 1 ? delimiters(part) : null
      if (math) {
        const holder = document.createElement(math.display ? "div" : "span")
        katex.render(math.tex, holder, { displayMode: math.display, throwOnError: false })
        fragment.append(holder)
      } else if (part) {
        fragment.append(part)
      }
    }
    node.replaceWith(fragment)
  }
}
