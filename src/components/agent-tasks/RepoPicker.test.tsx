/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RepoPicker } from "@/components/agent-tasks/RepoPicker"

const github = vi.hoisted(() => ({
  repos: [
    {
      id: 1,
      name: "ditto-app",
      fullName: "ditto-assistant/ditto-app",
      private: true,
      description: "",
      htmlUrl: "https://github.com/ditto-assistant/ditto-app",
      cloneUrl: "https://github.com/ditto-assistant/ditto-app.git",
      language: "TypeScript",
      defaultBranch: "v2",
    },
    {
      id: 2,
      name: "backend",
      fullName: "ditto-assistant/backend",
      private: true,
      description: "",
      htmlUrl: "https://github.com/ditto-assistant/backend",
      cloneUrl: "https://github.com/ditto-assistant/backend.git",
      language: "Go",
      defaultBranch: "main",
    },
  ],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-123" }),
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    data: { connected: true },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  }),
  useGitHubRepos: () => ({
    data: github.repos,
    isError: false,
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
  }),
}))

vi.mock("@/lib/recentRepos", () => ({
  getRecentRepos: () => [],
}))

function RepoPickerHarness(props: { onChange?: (value: string) => void }) {
  const [value, setValue] = createSignal("")
  return (
    <RepoPicker
      value={value()}
      onChange={(next) => {
        setValue(next)
        flush()
        props.onChange?.(next)
      }}
    />
  )
}

afterEach(() => cleanup())

describe("RepoPicker", () => {
  it("exposes an editable combobox and selects its active option", () => {
    render(() => <RepoPickerHarness />)
    const input = screen.getByRole("combobox", {
      name: "Repository (optional)",
    })

    fireEvent.focus(input)
    flush()
    expect(input).toHaveAttribute("aria-autocomplete", "list")
    flush()
    expect(input).toHaveAttribute("aria-expanded", "true")
    flush()
    expect(screen.getByRole("listbox")).toHaveAttribute(
      "id",
      input.getAttribute("aria-controls")
    )

    fireEvent.keyDown(input, { key: "ArrowDown" })
    flush()
    const options = screen.getAllByRole("option")
    flush()
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id)
    flush()
    expect(options[0]).toHaveAttribute("aria-selected", "true")

    fireEvent.keyDown(input, { key: "ArrowDown" })
    flush()
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id)
    flush()
    expect(options[1]).toHaveAttribute("aria-selected", "true")

    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(input).toHaveValue(github.repos[1].htmlUrl)
    flush()
    expect(input).toHaveAttribute("aria-expanded", "false")
    flush()
    expect(input).not.toHaveAttribute("aria-activedescendant")
  })

  it("lists every connected repo, and says when more are hidden", () => {
    const original = github.repos
    const make = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...original[0],
        id: index + 1,
        name: `repo-${index + 1}`,
        fullName: `acme/repo-${index + 1}`,
        htmlUrl: `https://github.com/acme/repo-${index + 1}`,
      }))
    try {
      github.repos = make(12)
      const first = render(() => <RepoPickerHarness />)
      fireEvent.focus(screen.getByRole("combobox"))
      flush()
      expect(screen.getAllByRole("option")).toHaveLength(12)
      expect(screen.queryByText(/Type to narrow the list/)).toBeNull()
      first.unmount()

      github.repos = make(60)
      render(() => <RepoPickerHarness />)
      const input = screen.getByRole("combobox")
      fireEvent.focus(input)
      flush()
      expect(screen.getAllByRole("option")).toHaveLength(50)
      expect(screen.getByText("10 more. Type to narrow the list.")).toBeTruthy()

      fireEvent.input(input, { target: { value: "repo-60" } })
      flush()
      expect(screen.getAllByRole("option")).toHaveLength(1)
      expect(screen.queryByText(/Type to narrow the list/)).toBeNull()
    } finally {
      github.repos = original
    }
  })

  it("dismisses the list on Escape without reaching the modal", () => {
    const parentKeyDown = vi.fn()
    render(() => (
      <div onKeyDown={parentKeyDown}>
        <RepoPickerHarness />
      </div>
    ))
    const input = screen.getByRole("combobox", {
      name: "Repository (optional)",
    })
    fireEvent.focus(input)
    flush()
    fireEvent.keyDown(input, { key: "ArrowDown" })
    flush()
    parentKeyDown.mockClear()

    fireEvent.keyDown(input, { key: "Escape" })
    flush()

    flush()
    expect(input).toHaveAttribute("aria-expanded", "false")
    flush()
    expect(parentKeyDown).not.toHaveBeenCalled()
  })

  it("keeps the toggle keyboard-focusable and pasted URLs editable", () => {
    const onChange = vi.fn()
    render(() => <RepoPickerHarness onChange={onChange} />)
    const input = screen.getByRole("combobox", {
      name: "Repository (optional)",
    })
    const toggle = screen.getByRole("button", {
      name: "Toggle repository list",
    })
    flush()
    expect(toggle).not.toHaveAttribute("tabindex", "-1")
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "false")

    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "true")

    const pasted = "https://github.com/example/custom-repo"
    fireEvent.input(input, { target: { value: pasted } })
    flush()
    expect(onChange).toHaveBeenLastCalledWith(pasted)
    flush()
    expect(input).toHaveValue(pasted)
  })
})
