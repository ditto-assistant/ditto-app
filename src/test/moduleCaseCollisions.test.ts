import { readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// iOS and desktop releases build on macOS, whose default filesystem is
// case-insensitive. Two modules in one folder whose names differ only by case
// (e.g. `JobTranscript.tsx` and `jobTranscript.ts`) resolve correctly on Linux
// CI but collide on a Mac: Vite tries `.ts` before `.tsx`, so an import of
// `./JobTranscript` silently loads `jobTranscript.ts` and the build fails with
// a missing export. This guard keeps that from reaching a release build again.

const ROOTS = ["src", "apps", "desktop", "simulator"]
const MODULE_EXT = /\.(?:test\.|spec\.)?(?:[cm]?[jt]sx?)$/

function walk(dir: string, out: Map<string, Set<string>>): void {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    // A missing root is fine; any other read failure must not pass silently.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  // Folders count too: `Foo/` and `foo/` (or `Foo/` and `foo.ts`) are one
  // path on a case-insensitive filesystem.
  const byFolded = new Map<string, Set<string>>()
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue
    const isDir = entry.isDirectory()
    if (isDir) walk(join(dir, entry.name), out)
    else if (!MODULE_EXT.test(entry.name)) continue
    const stem = isDir ? entry.name : entry.name.replace(MODULE_EXT, "")
    const folded = stem.toLowerCase()
    const stems = byFolded.get(folded) ?? new Set<string>()
    stems.add(stem)
    byFolded.set(folded, stems)
  }
  for (const [folded, stems] of byFolded) {
    if (stems.size > 1)
      out.set(relative(process.cwd(), join(dir, folded)), stems)
  }
}

describe("module file names", () => {
  it("never differ only by letter case within a folder", () => {
    const collisions = new Map<string, Set<string>>()
    for (const root of ROOTS) walk(join(process.cwd(), root), collisions)
    const report = [...collisions].map(
      ([path, stems]) => `${path}: ${[...stems].join(", ")}`
    )
    expect(report).toEqual([])
  })
})
