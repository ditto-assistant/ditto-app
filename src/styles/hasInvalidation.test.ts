import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * A `:has()` that is not in a selector's last compound (`.a:has(.b) span`)
 * costs every DOM insertion in the document, not just the ones near `.a`.
 *
 * Chromium keeps one invalidation set for all such rules. When an inserted
 * element could change any `:has()` argument, it applies that set to every
 * ancestor of the insertion, which ends at <html>, so whatever the rules
 * style to the right of their `:has()` is restyled across the whole page. A
 * class there restyles the few elements that carry it; a bare tag (`span`,
 * `div:first-child`, `> button`) or `*` restyles every span, div or button on
 * the page. Six such rules made each row the phone's agent list built on
 * scroll cost ~55 ms of style recalc at 4× CPU instead of ~18 ms, so the list
 * stuttered however few rows it mounted (ditto-app#2646).
 *
 * Name the element with a class instead. `tag:where(.class)` does not help;
 * neither does moving the tag in front (`span:is(.a:has(.b) *)`), which
 * makes it worse. Third-party CSS under src/a2ui/vendor is exempt: it loads
 * only with an a2ui surface.
 */

/** Split at top-level commas, outside (), [] and quotes. */
function splitSelectorList(list: string): string[] {
  const out: string[] = []
  let current = ""
  scan(list, (ch, depth) => {
    if (ch === "," && depth === 0) {
      out.push(current.trim())
      current = ""
    } else current += ch
  })
  out.push(current.trim())
  return out.filter(Boolean)
}

/** Split a complex selector into its compounds, dropping the combinators. */
function compounds(selector: string): string[] {
  const out: string[] = []
  let current = ""
  scan(selector, (ch, depth) => {
    if (depth === 0 && /[\s>+~]/.test(ch)) {
      if (current) out.push(current)
      current = ""
    } else current += ch
  })
  if (current) out.push(current)
  return out
}

/** Calls `visit` per character with the nesting depth of (), [] and quotes. */
function scan(text: string, visit: (ch: string, depth: number) => void): void {
  let depth = 0
  let quote = ""
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = ""
      visit(ch, depth + 1)
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      visit(ch, depth + 1)
      continue
    }
    if (ch === "(" || ch === "[") {
      visit(ch, depth)
      depth += 1
      continue
    }
    if (ch === ")" || ch === "]") {
      depth -= 1
      visit(ch, depth)
      continue
    }
    visit(ch, depth)
  }
}

/**
 * The arguments of each `:is()`, `:where()` and `:not()` in a compound.
 * `:not(span)` matches nearly everything, so it is as broad as a tag.
 */
function pseudoArguments(compound: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = -1
  let at = 0
  scan(compound, (ch, d) => {
    if (start < 0 && d === 0 && ch === "(") {
      if (/:(?:is|where|not)$/.test(compound.slice(0, at))) {
        start = at + 1
        depth = d
      }
    } else if (start >= 0 && d === depth && ch === ")") {
      out.push(...splitSelectorList(compound.slice(start, at)))
      start = -1
    }
    at += ch.length
  })
  return out
}

/** A compound led by a type selector or `*`, here or inside :is()/:where(). */
function isBroadCompound(compound: string): boolean {
  // An unqualified negation matches nearly every element, even :not(.class).
  if (compound.startsWith(":not(")) return true
  if (/^(\*|[a-z][a-z0-9]*)(?![a-z0-9-])/.test(compound)) return true
  return pseudoArguments(compound).some((argument) =>
    compounds(argument).some(isBroadCompound)
  )
}

/**
 * Whether a complex selector has a compound with `:has()` that is followed
 * by a compound led by a bare tag or `*`.
 */
function hasBroadNonSubjectHas(selector: string): boolean {
  const parts = compounds(selector)
  const firstHas = parts.findIndex((part) => part.includes(":has("))
  if (firstHas < 0) return false
  return parts.slice(firstHas + 1).some(isBroadCompound)
}

/** Whether only elements with some class or id can match the compound. */
function needsClass(compound: string): boolean {
  let own = ""
  scan(compound, (ch, depth) => {
    if (depth === 0) own += ch
  })
  if (/[.#]/.test(own)) return true
  if (!/^:(?:is|where)\(/.test(compound)) return false
  return pseudoArguments(compound).every((argument) =>
    needsClass(compounds(argument).at(-1) ?? "")
  )
}

/**
 * Whether a selector has `X ~ *` or `X + *` where X is not tied to a class
 * (`* + *`, `[role="switch"] ~ *`, `:has(.a) ~ *`). Chromium then restyles
 * every element after an insertion, with all its contents: the whole model
 * list for each row added to it.
 */
function restylesLaterSiblings(selector: string): boolean {
  let combinator = ""
  let current = ""
  const steps: { combinator: string; compound: string }[] = []
  const push = () => {
    if (current)
      steps.push({ combinator: combinator || " ", compound: current })
    if (current) combinator = ""
    current = ""
  }
  scan(selector, (ch, depth) => {
    if (depth === 0 && /[\s>+~]/.test(ch)) {
      push()
      if (ch.trim()) combinator = ch
    } else current += ch
  })
  push()
  return steps.some(
    ({ combinator: joined, compound }, i) =>
      (/[+~]/.test(joined) &&
        compound.startsWith("*") &&
        i > 0 &&
        !needsClass(steps[i - 1].compound)) ||
      pseudoArguments(compound).some(restylesLaterSiblings)
  )
}

/** The boxes that hold every row of the open chat. */
const FEED_ANCESTOR = /\.(?:shell-stage|chat-feed-container)(?![\w-])/
/** Skips the rest of the compound while the chat is showing. */
const CHAT_GUARD = /:where\(\s*:not\(\s*:has\(\s*>/

/**
 * Whether a selector has `X:has(.b)` where X holds the open chat. A `:has()`
 * that finds nothing reads every element under X, and it is asked again after
 * each insertion there: ~50 ms at 4x CPU with 300 turns loaded, for every
 * such rule set. Child steps (`:has(> .a > .b)`) stop at a fixed depth. When
 * the target has no fixed depth, put the chat guard in front of the `:has()`.
 */
function searchesTheChat(selector: string): boolean {
  return compounds(selector).some((compound) => {
    if (!FEED_ANCESTOR.test(compound)) return false
    const guard = compound.search(CHAT_GUARD)
    const open = compound.search(/:has\((?!\s*>)/)
    if (open >= 0) return guard < 0 || guard > open
    // `:has(> .a .b)` still reads everything under the child.
    return hasArguments(compound).some((argument) =>
      splitSelectorList(argument).some(
        (part) => (part.match(/>/g)?.length ?? 0) < compounds(part).length
      )
    )
  })
}

/** The argument of each `:has()` in a compound, nested ones included. */
function hasArguments(compound: string): string[] {
  return compound
    .split(":has(")
    .slice(1)
    .flatMap((rest) => {
      let depth = 1
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "(") depth++
        if (rest[i] === ")" && --depth === 0) return [rest.slice(0, i)]
      }
      return []
    })
}

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory())
      return path.startsWith(join("src", "a2ui", "vendor"))
        ? []
        : cssFiles(path)
    return entry.name.endsWith(".css") ? [path] : []
  })
}

function rulesMatching(test: (selector: string) => boolean): string[] {
  const found: string[] = []
  for (const file of cssFiles("src")) {
    // Blank comments out, keeping newlines so line numbers stay right.
    // Blank comments and string contents, keeping newlines so line numbers
    // stay right and a ":has(" in a content string is not a selector.
    const css = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
      .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (q) =>
        q.replace(/[^\n]/g, "_")
      )
    const prelude = /(^|[{};])([^{};@]+)\{/g
    let match: RegExpExecArray | null
    while ((match = prelude.exec(css))) {
      const selector = match[2].replace(/\s+/g, " ").trim()
      if (!splitSelectorList(selector).some(test)) continue
      const offset = match.index + match[1].length
      const leading = /^\s*/.exec(match[2])?.[0] ?? ""
      const line = css.slice(0, offset + leading.length).split("\n").length
      found.push(`${file}:${line} ${selector}`)
    }
  }
  return found
}

describe(":has() invalidation cost", () => {
  it("recognises the shapes that restyle the whole page", () => {
    expect(hasBroadNonSubjectHas(".a:has(.b) .preview-edit-mode span")).toBe(
      true
    )
    expect(
      hasBroadNonSubjectHas(".a:not(:has(button)) > div:first-child")
    ).toBe(true)
    expect(hasBroadNonSubjectHas(".a:has(.b) > .c *")).toBe(true)
    expect(hasBroadNonSubjectHas("span:where(.x):has(.b) h3")).toBe(true)
    // Any :has(), not just the last one; tags inside :is() count.
    expect(hasBroadNonSubjectHas(".a:has(.b) span:not(:has(.c))")).toBe(true)
    expect(hasBroadNonSubjectHas(".a:has(.b) > :is(button, a)")).toBe(true)
    // A class to the right, or :has() in the last compound, is fine.
    expect(hasBroadNonSubjectHas(".a:has(.b) .c .d")).toBe(false)
    expect(hasBroadNonSubjectHas(".a .b > button:not(:has(.c))")).toBe(false)
    expect(hasBroadNonSubjectHas(".a:has(> svg)")).toBe(false)
    expect(hasBroadNonSubjectHas(".a:has(.b):hover")).toBe(false)
    expect(hasBroadNonSubjectHas(".a:has(.b) > :not(.c)")).toBe(true)
    expect(hasBroadNonSubjectHas(".a:has(.b) > .d:not(.c)")).toBe(false)
    expect(hasBroadNonSubjectHas(".a:has(.b) :not(span)")).toBe(true)
    expect(hasBroadNonSubjectHas('.a:has(.b) :is([title="a)b"], span)')).toBe(
      true
    )
    // A quoted attribute value is not a compound.
    expect(hasBroadNonSubjectHas('.x:has(.y) [aria-label="Open file"]')).toBe(
      false
    )
  })

  it("no app stylesheet styles bare tags to the right of a :has()", () => {
    expect(rulesMatching(hasBroadNonSubjectHas)).toEqual([])
  })

  it("recognises the shapes that restyle every later sibling", () => {
    expect(restylesLaterSiblings(".list > * + *")).toBe(true)
    expect(restylesLaterSiblings('.a > b:not([role="switch"] ~ *)')).toBe(true)
    expect(restylesLaterSiblings(".a:not(:is(.b, :has(.b)) ~ *)")).toBe(true)
    expect(restylesLaterSiblings(".a:not(.b ~ *)")).toBe(false)
    expect(restylesLaterSiblings(":is(.a, .b) + *")).toBe(false)
    expect(restylesLaterSiblings(".a > * > *")).toBe(false)
  })

  it("no app stylesheet restyles every later sibling", () => {
    expect(rulesMatching(restylesLaterSiblings)).toEqual([])
  })

  it("recognises the shapes that search the whole chat", () => {
    expect(searchesTheChat(".x .shell-stage:has(.b) > .c")).toBe(true)
    expect(searchesTheChat(".shell-stage:not(:has(.b:active)) > .c")).toBe(true)
    expect(searchesTheChat(":where(.chat-feed-container):has(.b) .c")).toBe(
      true
    )
    expect(searchesTheChat(".shell-stage:has(> .a .b)")).toBe(true)
    expect(searchesTheChat(".shell-stage:has(> .a > .b, .c)")).toBe(true)
    expect(searchesTheChat(".shell-stage:has(> :where(.a) > .b:first-child)"))
      // Fixed depth.
      .toBe(false)
    expect(
      searchesTheChat(
        ".chat-feed-container:where(:not(:has(> .a > .chat-card-stage))):has(.b)"
      )
    ).toBe(false)
    expect(searchesTheChat(".shell-stage > .shell-header:not(:has(.b))")).toBe(
      false
    )
  })

  it("no app stylesheet searches the whole chat", () => {
    expect(rulesMatching(searchesTheChat)).toEqual([])
  })
})
