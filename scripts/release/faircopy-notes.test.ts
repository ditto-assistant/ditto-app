import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { faircopyNotes as repoFaircopyNotes } from "./tools/faircopy-notes"

const toolsDir = join(dirname(fileURLToPath(import.meta.url)), "tools")
const processTimeout = 60_000

function findReleaseTools(scratch: string): string {
  if (existsSync(join(toolsDir, "node_modules/@faircopy/cli/dist/cli.js"))) {
    return toolsDir
  }
  const isolated = join(scratch, "release-tools")
  cpSync(toolsDir, isolated, { recursive: true })
  const install = spawnSync(
    "bun",
    ["install", "--cwd", isolated, "--frozen-lockfile", "--ignore-scripts"],
    { encoding: "utf8", timeout: processTimeout }
  )
  if (install.status !== 0) {
    throw new Error(
      `Failed to install isolated release tools: ${install.error?.message ?? ""} ${install.stdout ?? ""}${install.stderr ?? ""}`
    )
  }
  return isolated
}

function runFaircopyNotes(
  releaseTools: string,
  files: string[]
): { status: number; output: string } {
  const run = spawnSync(
    "bun",
    [join(releaseTools, "faircopy-notes.ts"), ...files],
    { encoding: "utf8", timeout: processTimeout }
  )
  return {
    status: run.error ? 2 : (run.status ?? 2),
    output:
      (run.stdout ?? "") +
      (run.stderr ?? "") +
      (run.error ? `\nFaircopy process failed: ${run.error.message}` : ""),
  }
}

describe("required Faircopy CLI gate", () => {
  let directory: string
  let releaseTools: string

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "faircopy-notes-test-"))
    releaseTools = findReleaseTools(directory)
  }, processTimeout + 5_000)

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  it(
    "inspects every title and description and rejects a known writing defect",
    () => {
      const file = join(directory, "notes.json")
      const write = (description: string) =>
        writeFileSync(
          file,
          JSON.stringify({
            sections: [
              {
                title: "Chat",
                features: [{ type: "fixed", title: "Drafts", description }],
              },
            ],
          })
        )
      write("Your draft is safe — actually, it really is.")
      const bad = runFaircopyNotes(releaseTools, [file])
      expect(bad.status).toBe(1)
      expect(bad.output).toContain("no-em-dash")
      expect(bad.output).toContain("inspected=1 segments=3")
      write("Your draft survives a page reload.")
      const good = runFaircopyNotes(releaseTools, [file])
      expect(good.status).toBe(0)
      expect(good.output).toContain("inspected=1 segments=3")
      expect(() => repoFaircopyNotes([])).toThrow("No release notes")
    },
    2 * processTimeout + 5_000
  )
})
