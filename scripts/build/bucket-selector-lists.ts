import type { Plugin } from "postcss"
import parser from "postcss-selector-parser"

/**
 * Browsers index style rules by the id, class, attribute or tag at the end of
 * the selector and only test an element against rules it could match. A selector
 * ending in a list, `.shell :is(.a, .b)`, has no single key, so it is tested
 * against every element whenever styles are recalculated. The app has hundreds
 * of these, which slowed down every screen.
 *
 * This writes such selectors out one alternative at a time,
 * `.shell :is(.a), .shell :is(.b)`, which browsers can index. A list counts as
 * specific as its most specific alternative, so weaker alternatives are raised
 * to that level with a `:not()` that never excludes anything. Which elements
 * match, and which rule wins, does not change.
 */

type Specificity = [ids: number, classes: number, tags: number]

const compare = (a: Specificity, b: Specificity) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

const LEGACY_PSEUDO_ELEMENTS = new Set([
  ":before",
  ":after",
  ":first-line",
  ":first-letter",
])

/** Null when the specificity depends on something this does not model. */
export function specificity(selector: parser.Selector): Specificity | null {
  const total: Specificity = [0, 0, 0]
  for (const node of selector.nodes) {
    if (node.type === "id") total[0]++
    else if (node.type === "class" || node.type === "attribute") total[1]++
    else if (node.type === "tag") total[2]++
    else if (node.type === "nesting") return null
    else if (node.type === "pseudo") {
      const name = node.value.toLowerCase()
      if (name === ":where") continue
      if (name === ":is" || name === ":not" || name === ":has") {
        const strongest = strongestOf(node)
        if (!strongest) return null
        for (const i of [0, 1, 2] as const) total[i] += strongest[i]
      } else if (name.startsWith("::") || LEGACY_PSEUDO_ELEMENTS.has(name)) {
        if (node.nodes.length > 0) return null
        total[2]++
      } else if (node.nodes.length > 0) return null
      else total[1]++
    }
  }
  return total
}

function strongestOf(list: parser.Pseudo): Specificity | null {
  let strongest: Specificity = [0, 0, 0]
  for (const alternative of list.nodes) {
    const value = specificity(alternative)
    if (!value) return null
    if (compare(value, strongest) > 0) strongest = value
  }
  return strongest
}

const INDEXED = new Set(["id", "class", "attribute", "tag"])

const isList = (node: parser.Node): node is parser.Pseudo =>
  node.type === "pseudo" && (node.value === ":is" || node.value === ":where")

/** The list that keeps this selector out of the browser's index, if any. */
function unindexedList(selector: parser.Selector): parser.Pseudo | undefined {
  const nodes = selector.nodes
  const subject = nodes.slice(
    nodes.findLastIndex((node) => node.type === "combinator") + 1
  )
  if (subject.some((node) => INDEXED.has(node.type))) return undefined
  return subject.filter(isList).find((node) => node.nodes.length > 1)
}

/**
 * A `:not()` that is always true and has exactly this specificity. The padding
 * names could exist on a page, so `:where(:not(*))` (specificity zero) is what
 * keeps the argument from ever matching.
 */
const alwaysTrue = ([ids, classes, tags]: Specificity) =>
  // Several tags cannot share one compound, so chain them as descendants.
  `:not(${"_ ".repeat(Math.max(0, tags - 1))}${tags ? "_" : ""}${"#_".repeat(ids)}${"._".repeat(classes)}:where(:not(*)))`

function writeOut(selector: parser.Selector): string[] {
  const list = unindexedList(selector)
  if (!list) return [String(selector)]
  const strongest = list.value === ":is" ? strongestOf(list) : null
  if (list.value === ":is" && !strongest) return [String(selector)]
  const before = selector.nodes.slice(0, selector.index(list)).join("")
  const after = selector.nodes.slice(selector.index(list) + 1).join("")
  return list.nodes.flatMap((alternative) => {
    const text = String(alternative).trim()
    const weaker =
      strongest && compare(specificity(alternative)!, strongest) < 0
    const single = weaker
      ? `:where(${text})${alwaysTrue(strongest)}`
      : `${list.value}(${text})`
    return bucketSelectorLists(`${before}${single}${after}`)
  })
}

export function bucketSelectorLists(selector: string): string[] {
  const root = parser().astSync(selector)
  return root.nodes.flatMap(writeOut).map((text) => text.trim())
}

export const bucketSelectorListsPlugin = (): Plugin => ({
  postcssPlugin: "ditto:bucket-selector-lists",
  OnceExit(root) {
    root.walkRules(/:(?:is|where)\(/, (rule) => {
      const written = bucketSelectorLists(rule.selector)
      if (written.length > rule.selectors.length)
        rule.selector = written.join(", ")
    })
  },
})
