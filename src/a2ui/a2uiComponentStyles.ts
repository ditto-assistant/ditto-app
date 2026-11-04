import componentCss from "./vendor/basecoat-luma-a2ui.css?inline"

/**
 * The basecoat luma sections only A2UI renders (alert, avatar, button group,
 * field, input group, empty, item, kbd, label) are attached to the document
 * only while an A2UI surface is mounted. Their non-subject :has() rules,
 * present in the rule set at all, made Chrome restyle every svg, button and
 * input in the app on each feed insertion — the sent bubble and every
 * streamed token (ditto-app#3755). Nothing outside `.ditto-a2ui` uses those
 * classes, so the rest of the app renders the same with or without them.
 */

const STYLE_ID = "ditto-a2ui-component-styles"
let holders = 0

/** Attach the A2UI component styles; returns the matching release. */
export function holdA2UIComponentStyles(
  doc: Document | undefined = typeof document === "undefined"
    ? undefined
    : document
): () => void {
  if (!doc) return () => {}
  holders += 1
  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement("style")
    style.id = STYLE_ID
    style.textContent = componentCss
    doc.head.appendChild(style)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    holders -= 1
    if (holders === 0) doc.getElementById(STYLE_ID)?.remove()
  }
}
