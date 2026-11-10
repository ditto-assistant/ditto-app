import { execFileSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  NOTES_DIR,
  planReleaseNotes,
  writeReleaseNotesInput,
} from "./plan-release-notes"

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
})

function repository() {
  const cwd = mkdtempSync(join(tmpdir(), "release-notes-plan-"))
  directories.push(cwd)
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
  git("init", "-q", "-b", "main")
  git("config", "user.name", "Release test")
  git("config", "user.email", "release-test@example.test")
  mkdirSync(join(cwd, NOTES_DIR), { recursive: true })
  const commit = (file: string, text: string, subject = text) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true })
    writeFileSync(join(cwd, file), text)
    git("add", file)
    git("commit", "-q", "-m", subject)
    return git("rev-parse", "HEAD")
  }
  return { cwd, git, commit }
}

describe("release notes plan over real git history", () => {
  it("backfills interior gaps even when the latest notes exist and notes merges lag tags", () => {
    const { cwd, git, commit } = repository()
    commit(`${NOTES_DIR}/1.0.0.json`, "{}")
    git("tag", "v1.0.0")
    const first = commit("src/chat.ts", "first feature")
    git("tag", "v1.1.0")
    const second = commit("src/chat.ts", "second feature")
    git("tag", "v1.2.0")
    commit(`${NOTES_DIR}/1.1.0.json`, "{}")
    commit("src/chat.ts", "third feature")
    git("tag", "v1.3.0")
    commit(`${NOTES_DIR}/1.3.0.json`, "{}")
    commit("src/chat.ts", "unreleased feature")

    const plan = writeReleaseNotesInput(join(cwd, "input"), cwd)
    expect(plan.version).toBe("1.3.0")
    expect(plan.releases).toMatchObject([
      { version: "1.2.0", base: first, sha: second },
    ])
    expect(plan.releases).toHaveLength(1)
    const input = readFileSync(join(cwd, "input", "1.2.0.txt"), "utf8")
    expect(input).toContain("second feature")
    expect(input).not.toContain("first feature")
    expect(input).not.toContain("third feature")
    expect(input).not.toContain("unreleased feature")
  })

  it("keeps missed releases separate, uses numeric versions and ignores unrelated tags", () => {
    const { cwd, git, commit } = repository()
    commit(`${NOTES_DIR}/1.0.0.json`, "{}")
    git("tag", "v1.0.0")
    commit("src/a.ts", "one")
    git("tag", "v1.2.0")
    commit("src/a.ts", "two")
    git("tag", "v1.10.0")
    git("tag", "vnext")
    git("tag", "v9.0.0-rc.1")
    git("checkout", "-q", "-b", "unmerged", "v1.0.0")
    commit("src/b.ts", "unmerged")
    git("tag", "v99.0.0")
    git("checkout", "-q", "main")
    const plan = planReleaseNotes(cwd)
    expect(plan.version).toBe("1.10.0")
    expect(plan.releases.map((release) => release.version)).toEqual([
      "1.2.0",
      "1.10.0",
    ])
  })

  it("skips docs-only and notes-only releases without recreating pre-archive history", () => {
    const { cwd, git, commit } = repository()
    commit("src/a.ts", "old")
    git("tag", "v0.1.0")
    commit(`${NOTES_DIR}/1.0.0.json`, "{}")
    git("tag", "v1.0.0")
    commit("README.md", "docs")
    git("tag", "v1.0.1")
    commit(`${NOTES_DIR}/1.0.0.json`, '{"edited":true}')
    git("tag", "v1.0.2")
    expect(planReleaseNotes(cwd)).toEqual({ version: "1.0.2", releases: [] })
  })

  it("includes the root commit when no prior tag or notes exist", () => {
    const { cwd, git, commit } = repository()
    const root = commit("src/a.ts", "first ever feature")
    git("tag", "v1.0.0")
    const plan = writeReleaseNotesInput(join(cwd, "input"), cwd)
    expect(plan.releases).toMatchObject([
      { version: "1.0.0", base: null, sha: root },
    ])
    expect(readFileSync(join(cwd, "input/1.0.0.txt"), "utf8")).toContain(
      "first ever feature"
    )
  })
})
