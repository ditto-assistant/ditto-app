import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

// DITTO-1991: people confused "main memory" (the Space) with memories, so the
// user-facing name is "personal Space". Identifiers, API fields and comments
// keep "main"; only copy is checked here.
const SRC = resolve("src")
const MAIN_MEMORY = /\bmain\s+(?:memor(?:y|ies)|workspace)\b/i

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) return []
    return [path]
  })
}

/** Blank out comments, keeping line numbers, so only code and copy remain. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1")
}

describe("personal Space copy", () => {
  it("never calls the personal Space 'main memory' in app copy", () => {
    const files = sourceFiles(SRC)
    const hits = files.flatMap((file) =>
      withoutComments(readFileSync(file, "utf8"))
        .split("\n")
        .flatMap((line, i) =>
          MAIN_MEMORY.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []
        )
    )
    // Also catch copy wrapped across JSX lines ("your main\n memory").
    const wrapped = files.filter((file) =>
      /\bmain\s*\n\s*(?:memor(?:y|ies)|workspace)\b/i.test(
        withoutComments(readFileSync(file, "utf8"))
      )
    )
    expect(files.length).toBeGreaterThan(500)
    expect(hits).toEqual([])
    expect(wrapped).toEqual([])
  })
})
