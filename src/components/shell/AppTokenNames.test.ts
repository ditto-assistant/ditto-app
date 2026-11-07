import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

// The --v2-* custom properties were renamed to --app-* (DITTO-1756). A
// --v2-* read written on a branch older than the rename resolves to nothing,
// silently dropping its declaration, as #3615's composer cap did once merged.
const sources: string[] = []
const walk = (dir: string) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path)
    else if (/\.(css|tsx?)$/.test(entry.name) && path !== __filename)
      sources.push(path)
  }
}
walk(resolve("src"))

describe("app token names", () => {
  it("has no --v2-* custom properties left in src", () => {
    const offenders = sources.flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, i) =>
          /(?<![\w-])--v2-/.test(line) ? [`${path}:${i + 1}`] : []
        )
    )
    expect(sources.length).toBeGreaterThan(100)
    expect(offenders).toEqual([])
  })
})
