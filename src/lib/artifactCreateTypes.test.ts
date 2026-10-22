import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The backend's create endpoint stores text artifacts only as markdown, html,
// csv or bookmark, and answers 400 for any other artifactType. "document" is a
// display kind (DOCX), not a create type: sending it broke New document and
// Save response as document (DITTO-847).
const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : []
  })
}

describe("artifact create types", () => {
  it('never sends artifactType "document" from app source', () => {
    const files = sourceFiles(srcRoot)
    expect(files.length).toBeGreaterThan(100)
    const offenders = files
      .filter((file) =>
        /artifactType:\s*["']document["']/.test(readFileSync(file, "utf8"))
      )
      .map((file) => relative(srcRoot, file))
    expect(offenders).toEqual([])
  })
})
