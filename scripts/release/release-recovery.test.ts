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
import {
  recoveryCommit,
  resolveSupersededBotThreads,
} from "./publish-release-recovery"
import {
  extractReviewGuidance,
  validateRecovery,
} from "./prepare-release-recovery"
import { RELEASE_BOT, scopeProblem } from "./auto-merge-release-notes.mjs"
import {
  purgeDefectiveTranslations,
  readHeadCatalog,
} from "./generate-release-translations"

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

  it("refuses to reuse corrupted or review-excluded translations and applies verified bot suggestions", () => {
    const f = fixture()
    try {
      // Corrupt de translation in cache -> must not be reused
      ;(
        f.cache.translations["src/locales/de.json"] as Record<string, string>
      ).New = "Neu范围"
      expect(reuseReleaseTranslations(f.cache, f.cwd)).toBe(0)
      expect(f.read("src/locales/de.json")).toEqual({ Hello: "Hallo main" })

      // Provide a verified bot suggestion -> replaces corrupted value cleanly
      f.cache.suggestedTranslations = { de: { New: "Neu" } }
      expect(reuseReleaseTranslations(f.cache, f.cwd)).toBe(2)
      expect(f.read("src/locales/de.json")).toEqual({
        Hello: "Hallo main",
        New: "Neu",
      })
    } finally {
      rmSync(f.cwd, { recursive: true, force: true })
    }
  })

  it("refuses to reuse cached translations for an excluded locale", () => {
    const f = fixture()
    try {
      f.cache.excludedLocales = ["de"]
      expect(reuseReleaseTranslations(f.cache, f.cwd)).toBe(0)
      expect(f.read("src/locales/de.json")).toEqual({ Hello: "Hallo main" })
    } finally {
      rmSync(f.cwd, { recursive: true, force: true })
    }
  })

  it("extracts review guidance from bot threads and skips flagged notes/keys", () => {
    const head = "a".repeat(40)
    const rawZh = ["{", '  "Auto note": "在路由请求时учиты功能"', "}"].join(
      "\n"
    )
    const fakeApi = ((endpoint: string) => {
      if (endpoint === "graphql") {
        return {
          data: {
            repository: {
              pullRequest: {
                mergeStateStatus: "BLOCKED",
                reviewThreads: {
                  nodes: [
                    {
                      id: "T_zh",
                      isResolved: false,
                      path: "src/locales/zh-CN.json",
                      line: 2,
                      originalLine: 2,
                      comments: {
                        totalCount: 1,
                        nodes: [
                          {
                            createdAt: "2026-11-23T18:56:09Z",
                            author: { __typename: "Bot", login: "ditto-code" },
                            body: 'Fix Cyrillic:\n```suggestion\n  "Auto note": "在路由请求时考虑到功能",\n```',
                          },
                        ],
                      },
                    },
                    {
                      id: "T_note",
                      isResolved: false,
                      path: "src/components/WhatsNew/versions/3.134.1.json",
                      line: 5,
                      originalLine: 5,
                      comments: {
                        totalCount: 1,
                        nodes: [
                          {
                            createdAt: "2026-11-23T18:56:09Z",
                            author: { __typename: "Bot", login: "ditto-code" },
                            body: "Fix wording",
                          },
                        ],
                      },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            },
          },
        }
      }
      if (endpoint.includes("contents/src/locales/zh-CN.json")) {
        return {
          encoding: "base64",
          content: Buffer.from(rawZh).toString("base64"),
        }
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`)
    }) as never

    const guidance = extractReviewGuidance(
      4415,
      head,
      { sourceLocale: "en", targetLocales: ["zh-CN"] },
      { "Auto note": "Account for model support when routing your request." },
      fakeApi
    )
    expect(guidance.unresolvedBot).toBe(2)
    expect(
      guidance.flaggedNotes.has("src/components/WhatsNew/versions/3.134.1.json")
    ).toBe(true)
    expect(guidance.suggestedTranslations["zh-CN"]["Auto note"]).toBe(
      "在路由请求时考虑到功能"
    )
  })

  it("purges defective translations while preserving the shared lock and healthy locales", () => {
    const f = fixture()
    try {
      f.write("src/locales/de.json", { Hello: "Hallo范围" })
      f.write("src/locales/es.json", { Hello: "Hola" })
      f.write("src/locales/en.json", { Hello: "Hello" })
      const issues = purgeDefectiveTranslations(
        { sourceLocale: "en", targetLocales: ["es", "de"] },
        f.cwd
      )
      expect(issues).toHaveLength(1)
      expect(issues[0].locale).toBe("de")
      expect(f.read("src/locales/de.json")).toEqual({})
      expect(f.read("src/locales/es.json")).toEqual({ Hello: "Hola" })
      expect(f.read("src/locales/.solid-translate.lock").keys.Hello).toEqual(
        entry("Hello")
      )
    } finally {
      rmSync(f.cwd, { recursive: true, force: true })
    }
  })

  it("resolves only pre-push bot-only review threads after recovery push without refetching PR inventory", () => {
    const resolvedIds: string[] = []
    let inventoryCalls = 0
    let singleThreadCalls = 0
    const allThreads = [
      {
        id: "T_old_bot",
        isResolved: false,
        comments: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            {
              createdAt: "2026-11-23T18:00:00Z",
              author: { __typename: "Bot", login: "ditto-code" },
            },
          ],
        },
      },
      {
        id: "T_old_bot_2",
        isResolved: false,
        comments: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            {
              createdAt: "2026-11-23T18:01:00Z",
              author: { __typename: "Bot", login: "ditto-code" },
            },
          ],
        },
      },
      {
        id: "T_human",
        isResolved: false,
        comments: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            {
              createdAt: "2026-11-23T18:00:00Z",
              author: { __typename: "User", login: "Peyton-Spencer" },
            },
          ],
        },
      },
      {
        id: "T_new_bot",
        isResolved: false,
        comments: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            {
              createdAt: "2026-11-23T19:05:00Z",
              author: { __typename: "Bot", login: "ditto-code" },
            },
          ],
        },
      },
    ]
    const fakeApi = ((
      endpoint: string,
      options?: { body?: { query?: string; variables?: { threadId?: string } } }
    ) => {
      if (
        endpoint === "graphql" &&
        options?.body?.query?.includes("mutation")
      ) {
        resolvedIds.push(options.body.variables?.threadId ?? "")
        return {
          data: {
            resolveReviewThread: {
              thread: {
                id: options.body.variables?.threadId,
                isResolved: true,
              },
            },
          },
        }
      }
      if (
        endpoint === "graphql" &&
        options?.body?.query?.includes("node(id:$threadId)")
      ) {
        singleThreadCalls++
        const node = allThreads.find(
          (t) => t.id === options.body?.variables?.threadId
        )
        return { data: { node } }
      }
      inventoryCalls++
      return {
        data: {
          repository: {
            pullRequest: {
              mergeStateStatus: "BLOCKED",
              reviewThreads: {
                nodes: allThreads,
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        },
      }
    }) as never

    expect(
      resolveSupersededBotThreads(4415, "2026-11-23T19:00:00Z", fakeApi)
    ).toEqual(["T_old_bot", "T_old_bot_2"])
    expect(resolvedIds).toEqual(["T_old_bot", "T_old_bot_2"])
    expect(inventoryCalls).toBe(1)
    expect(singleThreadCalls).toBe(3)
  })

  it("allows recovery validation on PRs with translation quality defects while still rejecting structural defects", () => {
    const head = "a".repeat(40)
    const pkg = (version: string) => `{\n  "version": "${version}"\n}\n`
    const snapshot = {
      pr: {
        number: 4419,
        state: "open",
        draft: false,
        changed_files: 1,
        user: {
          id: RELEASE_BOT,
          type: "Bot",
          login: "ditto-release-notes[bot]",
        },
        title: "chore(release): v3.135.0 release notes and translations",
        head: {
          ref: "release-notes/v3.135.0",
          sha: head,
          repo: { id: 433285336 },
        },
        base: {
          ref: "main",
          repo: { id: 433285336, full_name: "ditto-assistant/ditto-app" },
        },
      },
      files: [{ filename: "src/locales/zh-CN.json", status: "modified" }],
      basePackage: pkg("3.128.5"),
      headPackage: pkg("3.128.5"),
      mainPackage: pkg("3.128.5"),
      releaseTag: "refs/tags/v3.135.0",
      notesTags: [],
      notes: {},
      translationConfig: { sourceLocale: "en", targetLocales: ["zh-CN"] },
      translations: {
        "src/locales/en.json": { Hello: "Hello" },
        "src/locales/zh-CN.json": { Hello: "你好учиты" },
        "src/locales/.solid-translate.lock": {
          version: 1,
          sourceLocale: "en",
          keys: { Hello: entry("Hello") },
        },
      },
      baseTranslations: { "src/locales/zh-CN.json": {} },
    }
    expect(
      validateRecovery(snapshot as never, {
        number: 4419,
        head,
        mode: "supersede",
      })
    ).toEqual({
      number: 4419,
      head,
      branch: "release-notes/v3.135.0",
      mode: "supersede",
    })

    const forged = structuredClone(snapshot)
    forged.translations["src/locales/.solid-translate.lock"].keys.Hello.hash =
      "forged"
    expect(() =>
      validateRecovery(forged as never, {
        number: 4419,
        head,
        mode: "supersede",
      })
    ).toThrow(/Unsafe recovery scope/)

    // A branch update merged main's new source string ahead of the lock and
    // the catalog (#3776): in-place regeneration must accept it, not stall.
    const drifted = {
      ...snapshot,
      translations: {
        ...snapshot.translations,
        "src/locales/en.json": { Hello: "Hello", Bye: "Bye" },
        "src/locales/zh-CN.json": { Hello: "你好" },
      },
    }
    expect(
      validateRecovery(drifted as never, {
        number: 4419,
        head,
        mode: "regenerate",
      })
    ).toEqual({
      number: 4419,
      head,
      branch: "release-notes/v3.135.0",
      mode: "regenerate",
    })
    expect(scopeProblem(drifted as never)).toBe("source and lock keys differ")
  })

  it("reads committed locale catalogs larger than Node's 1 MiB default maxBuffer", () => {
    const cwd = mkdtempSync(join(tmpdir(), "release-head-catalog-"))
    const git = (args: string[]) =>
      execFileSync("git", args, { cwd, stdio: "ignore" })
    try {
      git(["init", "-q", "-b", "main"])
      git(["config", "user.name", "test"])
      git(["config", "user.email", "test@example.test"])
      mkdirSync(join(cwd, "src/locales"), { recursive: true })
      const large: Record<string, string> = {}
      const payload = "x".repeat(1024)
      for (let i = 0; i < 1600; i++) {
        large[`key_${i}`] = payload
      }
      const raw = JSON.stringify(large, null, 2) + "\n"
      expect(Buffer.byteLength(raw)).toBeGreaterThan(1.5 * 1024 * 1024)
      writeFileSync(join(cwd, "src/locales/es.json"), raw)
      git(["add", "src/locales/es.json"])
      git(["commit", "-q", "-m", "add large locale"])

      const loaded = readHeadCatalog("es", cwd)
      expect(loaded.key_0).toBe(payload)
      expect(loaded.key_1599).toBe(payload)
      expect(readHeadCatalog("missing", cwd)).toEqual({})
    } finally {
      rmSync(cwd, { recursive: true, force: true })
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
