/** The anchor GitHub and most Markdown tools give a heading with this text. */
const headingAnchor = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-")

/** Some tools join the hyphens that a removed symbol or emoji leaves behind. */
const joinedAnchor = (anchor: string) =>
  anchor.replace(/-+/g, "-").replace(/^-|-$/g, "")

/** Anchors for headings in document order. A repeated one gets "-1", "-2"… */
function headingAnchors(labels: readonly string[]): string[] {
  const used = new Map<string, number>()
  return labels.map((label) => {
    const base = headingAnchor(label)
    let anchor = base
    let repeat = used.get(base) ?? 0
    while (used.has(anchor)) anchor = `${base}-${++repeat}`
    used.set(base, repeat)
    used.set(anchor, used.get(anchor) ?? 0)
    return anchor
  })
}

/** The position of the heading that `#fragment` names, or -1. */
export function headingIndexForFragment(
  labels: readonly string[],
  fragment: string
): number {
  let wanted = fragment.replace(/^#/, "")
  try {
    wanted = decodeURIComponent(wanted)
  } catch {
    // A stray "%" is part of the name as typed.
  }
  wanted = wanted.toLowerCase()
  if (!wanted) return -1
  const anchors = headingAnchors(labels)
  const exact = anchors.indexOf(wanted)
  if (exact !== -1) return exact
  const joined = joinedAnchor(wanted)
  return joined
    ? anchors.findIndex((anchor) => joinedAnchor(anchor) === joined)
    : -1
}
