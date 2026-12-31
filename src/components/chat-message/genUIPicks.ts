import type { GenUICardValue, GenUISection } from "./genUIProtocol"

type RespondAction = Extract<
  GenUICardValue["actions"][number],
  { kind: "respond" }
>

/**
 * The picks of a card's `options` sections, as text and back.
 *
 * An answer is saved only as the text that was sent. A sent card reads its
 * picks out of that text, so the writer and the reader live side by side.
 */

/**
 * `options` is the one section type that asks the user something. Its items
 * are choices ("selected" is in the item status enum), so when a card is
 * still awaiting an answer they render as toggles that feed the submit.
 * `checklist` is deliberately NOT selectable: its items carry
 * pending/working/complete marks, so it reports what Ditto is doing rather
 * than asking anything.
 */
export const isChoiceSection = (section: GenUISection): boolean =>
  section.type === "options" && section.items.length > 0

/** "Budget: 40", but "What should it do first? Say hello" after a question. */
export const labelledAnswer = (label: string, answer: string): string => {
  const name = label.trim()
  const ends = /[?!.:\u2026\uFF1F\uFF01\u3002\uFF1A]$/.test(name)
  return `${name}${ends ? "" : ":"} ${answer}`
}

const SEPARATOR = ", "

const pickedLine = (section: GenUISection, labels: string): string =>
  labelledAnswer(section.title || "Selected", labels)

/** Picked choices, rendered as text so Ditto reads them as the answer. */
export function formatPicks(
  sections: readonly GenUISection[],
  picked: readonly string[]
): string {
  return sections
    .filter(isChoiceSection)
    .map((section) => {
      const chosen = section.items
        .filter((item) => picked.includes(item.id))
        .map((item) => item.label.trim())
      return chosen.length ? pickedLine(section, chosen.join(SEPARATOR)) : ""
    })
    .filter(Boolean)
    .join("\n")
}

/**
 * The items whose labels make up `text`, in card order. A label may hold a
 * comma or start like another one, so each possible next label is tried, the
 * longest first: "Paris, Texas" is that item before it is "Paris" and "Texas".
 */
function itemsNamed(
  items: GenUISection["items"],
  text: string
): string[] | undefined {
  const longestFirst = [...items.entries()].sort(
    ([, a], [, b]) => b.label.trim().length - a.label.trim().length
  )
  for (const [index, item] of longestFirst) {
    const label = item.label.trim()
    if (!label || !text.startsWith(label)) continue
    if (text === label) return [item.id]
    if (!text.startsWith(label + SEPARATOR)) continue
    const rest = itemsNamed(
      items.slice(index + 1),
      text.slice(label.length + SEPARATOR.length)
    )
    if (rest) return [item.id, ...rest]
  }
  return undefined
}

/** The ids picked in a sent answer; none when it was skipped or typed. */
export function picksInAnswer(
  sections: readonly GenUISection[],
  answer: string
): string[] {
  const lines = answer.split("\n").map((line) => line.trim())
  const picks: string[] = []
  // From the end, because the button's own text comes first and could hold a
  // line that looks like a pick.
  let end = lines.length
  for (const section of sections.filter(isChoiceSection).reverse()) {
    const prefix = pickedLine(section, "")
    for (let at = end - 1; at >= 0; at--) {
      const found =
        lines[at].startsWith(prefix) &&
        itemsNamed(section.items, lines[at].slice(prefix.length))
      if (!found) continue
      picks.unshift(...found)
      end = at
      break
    }
  }
  return picks
}

/**
 * The text a button adds to the answer. The model writes it for the picks the
 * card started with, so once one of those is unpicked, a text that names it
 * would contradict the answer. Then the picks speak for themselves, along with
 * the button's label if the person chose between buttons.
 */
export function actionText(
  action: RespondAction | undefined,
  sections: readonly GenUISection[],
  picked: readonly string[],
  choseAction: boolean
): string {
  const response = action?.response ?? ""
  const namesUnpicked = sections
    .filter(isChoiceSection)
    .flatMap((section) => section.items)
    .some(
      (item) =>
        item.status === "selected" &&
        !picked.includes(item.id) &&
        namesLabel(response, item.label.trim())
    )
  if (!namesUnpicked) return response
  return choseAction ? (action?.label ?? "") : ""
}

/** Whether the text has the label as whole words, in any case. */
function namesLabel(text: string, label: string): boolean {
  if (!label) return false
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(
    `(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`,
    "iu"
  ).test(text)
}
