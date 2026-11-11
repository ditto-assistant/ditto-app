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

/** Split a selector list at its top-level commas. */
function splitSelectorList(list: string): string[] {
  const out: string[] = []
  let depth = 0
  let current = ""
  for (const ch of list) {
    if (ch === "(") depth += 1
    if (ch === ")") depth -= 1
    if (ch === "," && depth === 0) {
      out.push(current.trim())
      current = ""
    } else current += ch
  }
  out.push(current.trim())
  return out.filter(Boolean)
}

/**
 * Whether a complex selector has a `:has()` before its last compound with a
 * bare tag or `*` among the compounds after it.
 */
function hasBroadNonSubjectHas(selector: string): boolean {
  const at = selector.lastIndexOf(":has(")
  if (at < 0) return false
  let depth = 0
  let end = at + 4
  for (; end < selector.length; end++) {
    if (selector[end] === "(") depth += 1
    if (selector[end] === ")") {
      depth -= 1
      if (depth === 0) break
    }
  }
  // The rest of the anchor's own compound, then what follows it.
  const rest = selector.slice(end + 1)
  const ownCompound = /^[^\s>+~]*/.exec(rest)?.[0] ?? ""
  const tail = rest.slice(ownCompound.length).trim()
  if (!tail) return false
  return tail
    .split(/[\s>+~]+/)
    .filter(Boolean)
    .some((compound) => /^(\*|[a-z][a-z0-9]*)(?![a-z0-9-])/.test(compound))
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

function broadRules(): string[] {
  const found: string[] = []
  for (const file of cssFiles("src")) {
    // Blank comments out, keeping newlines so line numbers stay right.
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) =>
      c.replace(/[^\n]/g, " ")
    )
    const prelude = /(^|[{};])([^{};@]*:has\([^{]*)\{/g
    let match: RegExpExecArray | null
    while ((match = prelude.exec(css))) {
      const selector = match[2].replace(/\s+/g, " ").trim()
      if (!splitSelectorList(selector).some(hasBroadNonSubjectHas)) continue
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
    // A class to the right, or :has() in the last compound, is fine.
    expect(hasBroadNonSubjectHas(".a:has(.b) .c .d")).toBe(false)
    expect(hasBroadNonSubjectHas(".a .b > button:not(:has(.c))")).toBe(false)
    expect(hasBroadNonSubjectHas(".a:has(> svg)")).toBe(false)
    expect(hasBroadNonSubjectHas(".a:has(.b):hover")).toBe(false)
  })

  it("no app stylesheet styles bare tags to the right of a :has()", () => {
    expect(broadRules()).toEqual([])
  })
})
