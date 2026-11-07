import { describe, expect, it } from "vitest"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  type RecoveryCache,
  reuseReleaseTranslations,
} from "./reuse-release-translations"
import { recoveryCommit } from "./publish-release-recovery"

const entry = (source: string, context?: string) => ({
  source,
  hash: createHash("sha256").update(source).digest("hex").slice(0, 16),
  ...(context === undefined ? {} : { context }),
})
function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "release-reuse-"))
  mkdirSync(join(cwd, "src/locales"), { recursive: true })
  const write = (file: string, value: unknown) =>
    writeFileSync(join(cwd, file), JSON.stringify(value))
  const read = (file: string) =>
    JSON.parse(readFileSync(join(cwd, file), "utf8"))
  const config = { sourceLocale: "en", targetLocales: ["es", "de"] }
  const lock = {
    version: 1,
    sourceLocale: "en",
    keys: { Hello: entry("Hello") },
  }
  write("solid-translate.config.json", config)
  write("src/locales/en.json", { Hello: "Hello", New: "New" })
  write("src/locales/es.json", { Hello: "Hola de main" })
  write("src/locales/de.json", { Hello: "Hallo main" })
  write("src/locales/.solid-translate.lock", lock)
  const cache: RecoveryCache = {
    recovery: {
      number: 123,
      head: "a".repeat(40),
      branch: "release-notes/v1.0.0",
    },
    config,
    translations: {
      "src/locales/es.json": { Hello: "Hola anterior", New: "Nuevo" },
      "src/locales/de.json": { Hello: "Hallo alt", New: "Neu" },
      "src/locales/.solid-translate.lock": {
        ...lock,
        keys: { ...lock.keys, New: entry("New") },
      },
    },
  }
  return { cwd, read, write, cache }
}
describe("verified translation reuse", () => {
  it("preserves current main translations and adopts a complete pending key", () => {
    const f = fixture()
    try {
      expect(reuseReleaseTranslations(f.cache, f.cwd)).toBe(2)
      expect(f.read("src/locales/es.json")).toEqual({
        Hello: "Hola de main",
        New: "Nuevo",
      })
      expect(f.read("src/locales/de.json")).toEqual({
        Hello: "Hallo main",
        New: "Neu",
      })
      expect(f.read("src/locales/.solid-translate.lock").keys.New).toEqual(
        entry("New")
      )
      expect(reuseReleaseTranslations(f.cache, f.cwd)).toBe(0)
    } finally {
      rmSync(f.cwd, { recursive: true, force: true })
    }
  })
  it("repairs only the missing locale for a current key", () => {
    const f = fixture()
    try {
      f.write("src/locales/en.json", { Hello: "Hello" })
      f.write("src/locales/es.json", {})
      expect(reuseReleaseTranslations(f.cache, f.cwd)).toBe(1)
      expect(f.read("src/locales/es.json")).toEqual({ Hello: "Hola anterior" })
      expect(f.read("src/locales/de.json")).toEqual({ Hello: "Hallo main" })
    } finally {
      rmSync(f.cwd, { recursive: true, force: true })
    }
  })
  it.each([
    "changed source",
    "forged hash",
    "changed context",
    "partial targets",
    "blank target",
  ])("rejects %s without advancing the lock", (reason) => {
    const f = fixture()
    try {
      const old = f.cache.translations["src/locales/.solid-translate.lock"] as {
        keys: Record<string, ReturnType<typeof entry>>
      }
      if (reason === "changed source") old.keys.New = entry("Previous")
      if (reason === "forged hash") old.keys.New.hash = "0".repeat(16)
      if (reason === "changed context")
        f.write("src/locales/.solid-translate.lock", {
          version: 1,
          sourceLocale: "en",
          keys: { Hello: entry("Hello"), New: entry("Previous", "new hint") },
        })
      if (reason === "partial targets")
        delete (
          f.cache.translations["src/locales/de.json"] as Record<string, string>
        ).New
      if (reason === "blank target")
        (
          f.cache.translations["src/locales/de.json"] as Record<string, string>
        ).New = " "
      const before = f.read("src/locales/.solid-translate.lock")
      expect(reuseReleaseTranslations(f.cache, f.cwd)).toBe(0)
      expect(f.read("src/locales/.solid-translate.lock")).toEqual(before)
      expect(f.read("src/locales/es.json")).toEqual({ Hello: "Hola de main" })
    } finally {
      rmSync(f.cwd, { recursive: true, force: true })
    }
  })
})

it("rebuilds the tree from main, preserves old history, and rejects a concurrent remote reset", () => {
  const cwd = mkdtempSync(join(tmpdir(), "release-git-"))
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
  try {
    git(["init", "-b", "main"])
    git(["config", "user.name", "test"])
    git(["config", "user.email", "test@example.test"])
    writeFileSync(join(cwd, "code"), "old code")
    writeFileSync(join(cwd, "notes"), "original")
    git(["add", "."])
    git(["commit", "-m", "base"])
    git(["checkout", "-b", "release-notes/v1.0.0"])
    writeFileSync(join(cwd, "notes"), "old pending translation")
    git(["commit", "-am", "pending"])
    const old = git(["rev-parse", "HEAD"])
    git(["checkout", "main"])
    writeFileSync(join(cwd, "code"), "latest code")
    writeFileSync(join(cwd, "notes"), "conflicting main translation")
    git(["commit", "-am", "main advanced"])
    const main = git(["rev-parse", "HEAD"])
    writeFileSync(join(cwd, "notes"), "regenerated translation")
    git(["add", "notes"])
    const commit = recoveryCommit(main, old, git(["write-tree"]), git)
    expect(git(["show", `${commit}:code`])).toBe("latest code")
    expect(git(["show", `${commit}:notes`])).toBe("regenerated translation")
    expect(git(["rev-list", "--parents", "-n", "1", commit])).toBe(
      `${commit} ${old} ${main}`
    )
    git(["merge-base", "--is-ancestor", old, commit])
    const remote = join(cwd, "remote.git")
    git(["init", "--bare", remote])
    const ref = "refs/heads/release-notes/v1.0.0"
    git(["push", remote, `${old}:${ref}`, `${main}:refs/heads/main`])
    // Main is also an ancestor of the recovery commit, so a plain push would
    // accept this concurrent reset. An exact lease must reject it.
    git(["--git-dir", remote, "update-ref", ref, main, old])
    expect(() =>
      git([
        "push",
        `--force-with-lease=${ref}:${old}`,
        remote,
        `${commit}:${ref}`,
      ])
    ).toThrow()
    expect(git(["--git-dir", remote, "rev-parse", ref])).toBe(main)
    git(["--git-dir", remote, "update-ref", ref, old, main])
    git([
      "push",
      `--force-with-lease=${ref}:${old}`,
      remote,
      `${commit}:${ref}`,
    ])
    expect(git(["--git-dir", remote, "rev-parse", ref])).toBe(commit)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
