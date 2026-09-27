import { describe, expect, it } from "vitest"
import type { GitHubRepo } from "@/api/github"
import { buildRepoOptions, toggleRepoSelection } from "./V2CodeRepoPicker"

const repo = (
  fullName: string,
  extra: Partial<GitHubRepo> = {}
): GitHubRepo => ({
  id: fullName.length,
  name: fullName.split("/")[1],
  fullName,
  private: false,
  description: "",
  htmlUrl: `https://github.com/${fullName}`,
  cloneUrl: `https://github.com/${fullName}.git`,
  language: "",
  defaultBranch: "main",
  ...extra,
})

describe("toggleRepoSelection", () => {
  it("adds multiple repos, toggles equivalent URLs, and clears the selection", () => {
    const first = toggleRepoSelection([], "https://github.com/acme/app")
    const both = toggleRepoSelection(first, "https://github.com/acme/backend")
    expect(both).toHaveLength(2)
    expect(
      toggleRepoSelection(both, "https://github.com/acme/app.git")
    ).toEqual(["https://github.com/acme/backend"])
    expect(toggleRepoSelection(both, "")).toEqual([])
  })
})

describe("buildRepoOptions", () => {
  const github = [
    repo("omniaura/ditto-app"),
    repo("omniaura/backend", { private: true }),
  ]

  it("lists pinned, then recent, then GitHub, each repository once", () => {
    const options = buildRepoOptions({
      query: "",
      pinned: [
        {
          key: "omniaura/backend",
          fullName: "omniaura/backend",
          url: "https://github.com/omniaura/backend",
        },
      ],
      recent: [
        {
          fullName: "Omniaura/Ditto-App",
          url: "https://github.com/Omniaura/Ditto-App.git",
        },
      ],
      github,
    })
    expect(options.map((option) => [option.section, option.key])).toEqual([
      ["pinned", "omniaura/backend"],
      ["recent", "omniaura/ditto-app"],
    ])
  })

  it("filters by the query, case-insensitively", () => {
    const options = buildRepoOptions({
      query: "BACK",
      pinned: [],
      recent: [],
      github,
    })
    expect(options.map((option) => option.fullName)).toEqual([
      "omniaura/backend",
    ])
  })

  it("offers a pasted URL that matches nothing", () => {
    const options = buildRepoOptions({
      query: "https://github.com/someone/else",
      pinned: [],
      recent: [],
      github,
    })
    expect(options).toEqual([
      expect.objectContaining({ section: "typed", key: "someone/else" }),
    ])
  })

  it("does not offer free text that is not a repository", () => {
    expect(
      buildRepoOptions({ query: "zzz", pinned: [], recent: [], github })
    ).toEqual([])
  })
})
