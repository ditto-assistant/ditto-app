import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve as resolvePath } from "node:path"
import { describe, expect, it } from "vitest"

// The global vendored luma plus the A2UI-only part must reassemble into
// upstream luma exactly, and the global part must hold no non-subject :has()
// rule. Why the split exists: ditto-app#3755 and the files' headers.

const read = (name: string) =>
  readFileSync(resolvePath(__dirname, name), "utf8")
const upstream = readFileSync(
  createRequire(import.meta.url).resolve("basecoat-css/styles/luma"),
  "utf8"
)

const HEADER_END = "ditto-vendor-header-end */\n"
const afterHeader = (css: string) =>
  css.slice(css.indexOf(HEADER_END) + HEADER_END.length)

const globalBody = afterHeader(read("basecoat-luma.css"))
const partFile = afterHeader(read("basecoat-luma-a2ui.css"))

/** Each `ditto-split-begin: <name>` section of the A2UI-only file, by name. */
function splitSections(css: string): Map<string, string[]> {
  const sections = new Map<string, string[]>()
  let current: string[] | null = null
  for (const line of css.split("\n")) {
    const begin = line.match(/^ {2}\/\* ditto-split-begin: (.+) \*\/$/)
    if (begin) {
      current = []
      sections.set(begin[1], current)
    } else if (line === "  /* ditto-split-end */") {
      current = null
    } else if (current) {
      current.push(line)
    }
  }
  return sections
}

function reassemble(globalCss: string, sections: Map<string, string[]>) {
  const out: string[] = []
  for (const line of globalCss.split("\n")) {
    const cut = line.match(
      /^ {2}\/\* ditto-split: (.+) \(basecoat-luma-a2ui\.css\) \*\/$/
    )
    if (!cut) {
      out.push(line)
      continue
    }
    const section = sections.get(cut[1])
    if (!section) throw new Error(`no ditto-split-begin for ${cut[1]}`)
    out.push(...section)
    sections.delete(cut[1])
  }
  if (sections.size) throw new Error(`unplaced: ${[...sections.keys()]}`)
  return out.join("\n")
}

/** Removes the contents of every :has(...) so the rest of a selector shows. */
function outsideHas(selector: string): string {
  let out = ""
  let depth = 0
  for (let i = 0; i < selector.length; i++) {
    if (depth === 0 && selector.startsWith(":has(", i)) {
      out += ":has()"
      depth = 1
      i += 4
      continue
    }
    if (depth > 0) {
      if (selector[i] === "(") depth++
      else if (selector[i] === ")") depth--
      continue
    }
    out += selector[i]
  }
  return out
}

/** A :has() in the selector gates a different element: a combinator follows. */
const nonSubjectSelector = (selector: string) =>
  /:has\(\)[^{]*?[\s>+~]\s*[^\s{]/.test(outsideHas(selector))

type Block = { prelude: string; body: string }

/** Every `prelude { body }` block, nested ones included. */
function blocks(css: string): Block[] {
  const out: Block[] = []
  const stack: { prelude: string; start: number }[] = []
  let prelude = ""
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => " ".repeat(c.length))
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === "{") {
      stack.push({ prelude: prelude.trim(), start: i + 1 })
      prelude = ""
    } else if (ch === "}") {
      const frame = stack.pop()
      if (frame)
        out.push({
          prelude: frame.prelude,
          body: text.slice(frame.start, i),
        })
      prelude = ""
    } else if (ch === ";") {
      prelude = ""
    } else {
      prelude += ch
    }
  }
  return out
}

/**
 * A block whose generated CSS has a non-subject :has(): the selector itself,
 * a nested rule under a :has() selector, or an `@apply [&_x]`/`[&>x]` variant
 * on one (Tailwind emits `sel:has(...) x`).
 */
const nonSubjectHas = (block: Block) =>
  !block.prelude.startsWith("@") &&
  (nonSubjectSelector(block.prelude) ||
    (block.prelude.includes(":has(") &&
      (/[{]/.test(block.body) || /\[&[_>+~]/.test(block.body))))

describe("vendored basecoat luma", () => {
  it("reassembles into upstream luma byte for byte", () => {
    const sections = splitSections(partFile)
    expect([...sections.keys()]).toEqual([
      "Button Group",
      "Alert, Avatar",
      "Field, Input Group, Empty, Item, Kbd, Label",
    ])
    expect(reassemble(globalBody, sections)).toBe(upstream)
  })

  it("compiles the A2UI-only part inside @layer components", () => {
    expect(partFile).toMatch(/^@reference "tailwindcss";/)
    expect(partFile).toContain("@layer components {\n  /* ditto-split-begin")
    expect(partFile.trimEnd().endsWith("}")).toBe(true)
  })

  it("keeps non-subject :has() rules out of the global stylesheet", () => {
    const unscoped = blocks(globalBody)
      .filter(nonSubjectHas)
      .map((block) => block.prelude)
    expect(unscoped).toEqual([])
  })

  it("finds the non-subject :has() rules it guards (the check can fail)", () => {
    const found = blocks(upstream)
      .filter(nonSubjectHas)
      .map((block) => block.prelude)
    // The three shapes: a combinator after :has(), a nested rule under one,
    // and an @apply descendant variant on one.
    expect(found).toContain(
      ".alert:has(> svg) > :is(h2, h3, h4, h5, h6, strong, [data-title])"
    )
    expect(found).toContain(
      ".button-group:has(> .btn[data-variant='outline']),\n  .button-group:has(> .select > button.btn[data-variant='outline'])"
    )
    expect(found).toContain(".empty figure:has(> svg:only-child)")
    // A subject :has() with only declarations is fine anywhere.
    expect(found).not.toContain(".item > figure:has(> img)")
    // All of them are in the A2UI-only part.
    const moved = blocks(partFile)
      .filter(nonSubjectHas)
      .map((block) => block.prelude)
    expect(moved.sort()).toEqual([...found].sort())
  })
})
