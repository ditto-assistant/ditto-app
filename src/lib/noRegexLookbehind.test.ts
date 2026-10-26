import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// iOS Safari and WKWebView before 16.4 cannot parse regex lookbehind; one
// literal makes its whole module throw a SyntaxError at load (DITTO-1089).
// Tests run in Node and may use it; shipped source may not.
const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..")
const lookbehind = /\(\?<[=!]/

function shippedSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return shippedSources(path)
    return /\.(?:ts|tsx|js|jsx)$/.test(entry.name) &&
      !/\.test\.(?:ts|tsx|js|jsx)$/.test(entry.name)
      ? [path]
      : []
  })
}

describe("older iOS regex support", () => {
  it("ships no regex lookbehind", () => {
    const files = shippedSources(srcRoot)
    expect(files.length).toBeGreaterThan(100)
    const offenders = files
      .filter((file) => lookbehind.test(readFileSync(file, "utf8")))
      .map((file) => relative(srcRoot, file))
    expect(offenders).toEqual([])
  })
})
