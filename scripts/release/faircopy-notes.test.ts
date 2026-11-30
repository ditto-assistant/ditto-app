import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { faircopyNotes as repoFaircopyNotes } from "./tools/faircopy-notes"

const toolsDir = join(dirname(fileURLToPath(import.meta.url)), "tools")

function runFaircopyNotes(
  scratch: string,
  files: string[]
): { status: number; output: string } {
  if (existsSync(join(toolsDir, "node_modules/@faircopy/cli/dist/cli.js"))) {
    return repoFaircopyNotes(files)
  }
  const isolated = join(scratch, "release-tools")
  if (!existsSync(join(isolated, "node_modules/@faircopy/cli/dist/cli.js"))) {
    cpSync(toolsDir, isolated, { recursive: true })
    const install = spawnSync(
      "bun",
      ["install", "--cwd", isolated, "--frozen-lockfile", "--ignore-scripts"],
      { encoding: "utf8", timeout: 60_000 }
    )
    if (install.status !== 0) {
      throw new Error(
        `Failed to install isolated release tools: ${install.error?.message ?? ""} ${install.stdout ?? ""}${install.stderr ?? ""}`
      )
    }
  }
  const run = spawnSync(
    "bun",
    [join(isolated, "faircopy-notes.ts"), ...files],
    { encoding: "utf8", timeout: 60_000 }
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
  it("inspects every title and description and rejects a known writing defect", () => {
    const directory = mkdtempSync(join(tmpdir(), "faircopy-notes-test-"))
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
    try {
      write("Your draft is safe — actually, it really is.")
      const bad = runFaircopyNotes(directory, [file])
      expect(bad.status).toBe(1)
      expect(bad.output).toContain("no-em-dash")
      expect(bad.output).toContain("inspected=1 segments=3")
      write("Your draft survives a page reload.")
      const good = runFaircopyNotes(directory, [file])
      expect(good.status).toBe(0)
      expect(good.output).toContain("inspected=1 segments=3")
      expect(() => repoFaircopyNotes([])).toThrow("No release notes")
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
