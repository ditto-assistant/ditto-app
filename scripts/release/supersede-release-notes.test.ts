import { describe, expect, it } from "vitest"
import type { ReleaseNotesPlan } from "./plan-release-notes"
import {
  closeSuperseded,
  isStale,
  type OpenGeneratedPr,
  supersededBy,
  supersedeSource,
} from "./supersede-release-notes"

const notes = (version: string) =>
  `src/components/WhatsNew/versions/${version}.json`
const plan = (version: string, ...releases: string[]): ReleaseNotesPlan => ({
  version,
  releases: releases.map((release) => ({
    version: release,
    sha: "a".repeat(40),
    base: null,
    notes: notes(release),
    commits: `${release}.txt`,
  })),
})
const pr = (number: number, version: string): OpenGeneratedPr => ({
  number,
  head: {
    sha: String(number).padStart(40, "0"),
    ref: `release-notes/v${version}`,
  },
  user: { id: 316714704 },
})
const all = () => true

describe("stale generated release PRs", () => {
  it("is stale only when a newer release is planned (DITTO-2247 #3834)", () => {
    // #3834 stopped at 3.35.3 while 3.35.4 → 3.51.0 were tagged behind it.
    expect(
      isStale("3.35.3", plan("3.51.0", "3.35.1", "3.35.2", "3.51.0"))
    ).toBe(true)
    // A newer tag with no source changes plans nothing new: no churn.
    expect(isStale("3.35.3", plan("3.35.4", "3.35.1", "3.35.2"))).toBe(false)
    // An open PR at the newest tag is the one to finish.
    expect(isStale("3.51.0", plan("3.51.0", "3.51.0"))).toBe(false)
  })

  it("supersedes the newest outgrown PR, never a current one", () => {
    const outgrown = plan("3.51.0", "3.36.0", "3.51.0")
    expect(
      supersedeSource([pr(1, "3.30.0"), pr(2, "3.35.3")], outgrown, all)?.number
    ).toBe(2)
    expect(
      supersedeSource([pr(2, "3.35.3"), pr(3, "3.51.0")], outgrown, all)
    ).toBeNull()
    expect(supersedeSource([], outgrown, all)).toBeNull()
    expect(supersedeSource([pr(2, "3.35.3")], outgrown, () => false)).toBeNull()
  })
})

describe("closing superseded PRs", () => {
  const present = (files: string[]) => (file: string) => files.includes(file)

  it("closes a no-notes top version once all of its added notes are covered", () => {
    const added = [notes("3.35.1"), notes("3.35.2")]
    expect(
      supersededBy(
        "3.35.3",
        "3.51.0",
        added,
        present([...added, notes("3.51.0")])
      )
    ).toBe(true)
    // The legacy rule required 3.35.3.json, which never exists: the leak.
  })

  it("keeps an older PR whose notes the replacement dropped", () => {
    const added = [notes("3.35.1"), notes("3.35.2")]
    expect(
      supersededBy("3.35.3", "3.51.0", added, present([notes("3.35.1")]))
    ).toBe(false)
  })

  it("never closes a newer PR, and an equal version needs its own entry", () => {
    expect(supersededBy("3.52.0", "3.51.0", [], all)).toBe(false)
    expect(supersededBy("3.51.0", "3.51.0", [], present([]))).toBe(false)
    expect(
      supersededBy("3.51.0", "3.51.0", [], present([notes("3.51.0")]))
    ).toBe(true)
  })

  function fakeGitHub(
    existingComments: { body: string; user: { id: number } }[] = []
  ) {
    const calls: string[] = []
    const files: Record<number, { filename: string; status: string }[]> = {
      3834: [
        { filename: "package.json", status: "modified" },
        { filename: notes("3.35.1"), status: "added" },
        { filename: notes("3.35.2"), status: "added" },
      ],
      3900: [{ filename: notes("3.40.0"), status: "added" }],
    }
    const human = { ...pr(3901, "3.30.0"), user: { id: 1 } }
    const request = ((endpoint: string, options?: { method?: string }) => {
      calls.push(`${options?.method ?? "GET"} ${endpoint.split("?")[0]}`)
      if (endpoint.startsWith("repos/ditto-assistant/ditto-app/pulls?"))
        return [
          [pr(3834, "3.35.3"), pr(3900, "3.40.0"), pr(4000, "3.51.0"), human],
        ]
      const match = /pulls\/(\d+)\/files/.exec(endpoint)
      if (match) return [files[Number(match[1])]]
      if (/issues\/\d+\/comments\?/.test(endpoint)) return [existingComments]
      if (/pulls\/\d+$/.test(endpoint) && !options?.method)
        return { state: "open" }
      return {}
    }) as never
    const exists = present([notes("3.35.1"), notes("3.35.2"), notes("3.51.0")])
    const writes = () => calls.filter((call) => !call.startsWith("GET"))
    return { calls, request, exists, writes }
  }

  it("closes only covered, still-open release-bot PRs and comments first", () => {
    const gh = fakeGitHub()
    expect(closeSuperseded(4000, "3.51.0", gh)).toEqual([3834])
    expect(gh.writes()).toEqual([
      "POST repos/ditto-assistant/ditto-app/issues/3834/comments",
      "PATCH repos/ditto-assistant/ditto-app/pulls/3834",
    ])
    expect(gh.calls.some((call) => call.includes("3901"))).toBe(false)
  })

  it("does not comment twice when retrying a failed close", () => {
    const gh = fakeGitHub([
      {
        body: "Superseded by #4000 ...\n\n<!-- release-notes-superseded-by:4000 -->",
        user: { id: 316714704 },
      },
    ])
    expect(closeSuperseded(4000, "3.51.0", gh)).toEqual([3834])
    expect(gh.writes()).toEqual([
      "PATCH repos/ditto-assistant/ditto-app/pulls/3834",
    ])
  })
})
