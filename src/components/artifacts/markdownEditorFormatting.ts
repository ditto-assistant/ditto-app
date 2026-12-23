/** Native font commands use legacy HTML sizes. Keep the visible px values
 * exact and within the document renderer's safe style range. */
export const editorFontSizes = [10, 13, 16, 18, 24, 32, 48] as const
export const editorFontFamilies = [
  "Arial",
  "Georgia",
  "Courier New",
  "Inter",
  "Open Sans",
  "Nunito",
  "Lora",
  "Playfair Display",
  "Source Serif 4",
  "JetBrains Mono",
  "Ditto Brand Local",
  "system-ui",
  "serif",
  "monospace",
] as const
// Numeric words (for example Source Serif 4) require a quoted CSS family.
export const editorFontFamilyCSS = (family: string) => {
  const unquoted = family.trim().replace(/^(["'])(.*)\1$/, "$2")
  if (unquoted.toLowerCase() === "ditto brand local")
    return '"Ditto Brand Local", Arial, sans-serif'
  const families: string[] = []
  let start = 0
  let quote = ""
  for (let index = 0; index < family.length; index++) {
    const character = family[index]
    if (
      (character === '"' || character === "'") &&
      family[index - 1] !== "\\"
    ) {
      if (!quote) quote = character
      else if (quote === character) quote = ""
    } else if (character === "," && !quote) {
      families.push(family.slice(start, index).trim())
      start = index + 1
    }
  }
  families.push(family.slice(start).trim())
  return families
    .map((part) => {
      // Already quoted names can contain commas or escaped characters.
      if (/^(["']).*\1$/.test(part)) return part
      return /\d/.test(part) ? JSON.stringify(part) : part
    })
    .join(", ")
}

export const escapeEditorHTML = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!
  )

/** Work on the serialization clone, never the live DOM or its undo history. */
export function normalizeNativeFontElements(root: HTMLElement) {
  for (const font of Array.from(root.querySelectorAll("font"))) {
    const span = document.createElement("span")
    const family = font.getAttribute("face")
    const size = Number(font.getAttribute("size"))
    if (family) span.style.fontFamily = editorFontFamilyCSS(family)
    if (size >= 1 && size <= editorFontSizes.length)
      span.style.fontSize = `${editorFontSizes[size - 1]}px`
    span.append(...Array.from(font.childNodes))
    font.replaceWith(span)
  }
}

export const needsRichFormatting = (element: HTMLElement) =>
  element.matches("font") ||
  !!element.querySelector("font,u strong,u b,u em,u i,strong u,b u,em u,i u") ||
  [
    element,
    ...Array.from(element.querySelectorAll<HTMLElement>("[style]")),
  ].some(
    (node) =>
      !!(
        node.style.fontFamily ||
        node.style.fontSize ||
        node.style.fontWeight ||
        node.style.fontStyle ||
        node.style.textDecoration ||
        (node.style.textAlign &&
          node.style.textAlign !== node.dataset.markdownAlignment)
      )
  )

export function editorTableHTML(rows: number, columns: number) {
  if (
    !Number.isInteger(rows) ||
    !Number.isInteger(columns) ||
    rows < 2 ||
    rows > 20 ||
    columns < 1 ||
    columns > 8
  )
    return null
  const cells = (tag: "th" | "td") =>
    Array.from({ length: columns }, () => `<${tag}><br></${tag}>`).join("")
  return `<table><thead><tr>${cells("th")}</tr></thead><tbody>${Array.from({ length: rows - 1 }, () => `<tr>${cells("td")}</tr>`).join("")}</tbody></table><p><br></p>`
}

/** Move only between existing cells. At either boundary normal Tab leaves the table. */
export function moveEditorTableCell(root: HTMLElement, backwards: boolean) {
  const selection = window.getSelection()
  const anchor = selection?.anchorNode
  const element = anchor instanceof Element ? anchor : anchor?.parentElement
  const cell = element?.closest("th,td")
  const table = cell?.closest("table")
  if (!cell || !table || !root.contains(table)) return false
  const cells = Array.from(table.querySelectorAll("th,td"))
  const next = cells[cells.indexOf(cell) + (backwards ? -1 : 1)]
  if (!next) return false
  const range = document.createRange()
  range.selectNodeContents(next)
  range.collapse(true)
  selection?.removeAllRanges()
  selection?.addRange(range)
  return true
}
