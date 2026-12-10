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
  let bad: ReturnType<typeof runFaircopyNotes>
  let good: ReturnType<typeof runFaircopyNotes>

  beforeAll(
    () => {
      directory = mkdtempSync(join(tmpdir(), "faircopy-notes-test-"))
      const releaseTools = findReleaseTools(directory)
      const file = join(directory, "notes.json")
      const run = (description: string) => {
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
        return runFaircopyNotes(releaseTools, [file])
      }
      bad = run("Your draft is safe — actually, it really is.")
      good = run("Your draft survives a page reload.")
    },
    3 * processTimeout + 5_000
  )

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  it("inspects every title and description and rejects a known writing defect", () => {
    expect(bad.status).toBe(1)
    expect(bad.output).toContain("no-em-dash")
    expect(bad.output).toContain("inspected=1 segments=3")
    expect(good.status).toBe(0)
    expect(good.output).toContain("inspected=1 segments=3")
    expect(() => repoFaircopyNotes([])).toThrow("No release notes")
  })
})
