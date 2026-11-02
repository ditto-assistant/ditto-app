import { beforeEach, describe, expect, it } from "vitest"
import { addRecentRepo, getRecentRepos } from "./recentRepos"

describe("recent repository account isolation", () => {
  beforeEach(() => localStorage.clear())

  it("never exposes private repository metadata across A to B to A", () => {
    const accountA = { uid: "user-a", accountVersion: 0 }
    const accountB = { uid: "user-b", accountVersion: 1 }

    addRecentRepo(accountA, {
      fullName: "private-a/secret-repo",
      url: "git@github.com:private-a/secret-repo.git",
      private: true,
    })

    expect(getRecentRepos(accountB)).toEqual([])
    addRecentRepo(accountB, {
      fullName: "private-b/another-secret",
      url: "https://github.com/private-b/another-secret",
      private: true,
    })
    expect(getRecentRepos(accountA)).toEqual([
      expect.objectContaining({ fullName: "private-a/secret-repo" }),
    ])
    expect(getRecentRepos(accountA)[0]?.url).not.toContain("private-b")
  })

  it("does not reuse recents after the same uid gets a new account state", () => {
    addRecentRepo(
      { uid: "user-a", accountVersion: 4 },
      { fullName: "a/old", url: "https://github.com/a/old" }
    )

    expect(getRecentRepos({ uid: "user-a", accountVersion: 5 })).toEqual([])
  })
})
