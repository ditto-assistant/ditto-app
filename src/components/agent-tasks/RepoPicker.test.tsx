/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mockRepos = vi.hoisted(() => ({ data: [] as unknown[] }))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ChevronDown: Icon,
    FolderGit2: Icon,
    Github: Icon,
    Lock: Icon,
    X: Icon,
  }
})

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    isPending: false,
    isLoading: false,
    data: { connected: true },
  }),
  useGitHubRepos: () => ({
    isPending: false,
    isError: false,
    get data() {
      return mockRepos.data
    },
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/lib/recentRepos", () => ({
  getRecentRepos: () => [],
}))

import { RepoPicker } from "./RepoPicker"

function makeRepos(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    name: `repo-${i}`,
    fullName: `acme/repo-${i}`,
    htmlUrl: `https://github.com/acme/repo-${i}`,
    private: false,
    language: null,
  }))
}

function openDropdown() {
  render(() => <RepoPicker value="" onChange={() => {}} />)
  fireEvent.focus(screen.getByLabelText("Repository (optional)"))
}

describe("RepoPicker", () => {
  beforeEach(() => {
    mockRepos.data = []
  })

  it("lists more than eight connected repos (issue #2047)", () => {
    mockRepos.data = makeRepos(12)
    openDropdown()

    const options = screen.getAllByRole("option")
    expect(options).toHaveLength(12)
    // The 9th+ repos used to be cut off by a hard slice(0, 8).
    expect(screen.getByText("repo-8")).toBeTruthy()
    expect(screen.getByText("repo-11")).toBeTruthy()
  })

  it("caps rendering and says how many repos are hidden", () => {
    mockRepos.data = makeRepos(53)
    openDropdown()

    expect(screen.getAllByRole("option")).toHaveLength(50)
    expect(
      screen.getByText("3 more — keep typing to narrow the list")
    ).toBeTruthy()
  })

  it("shows no overflow hint when everything fits", () => {
    mockRepos.data = makeRepos(12)
    openDropdown()

    expect(screen.queryByText(/keep typing to narrow the list/)).toBeNull()
  })
})
