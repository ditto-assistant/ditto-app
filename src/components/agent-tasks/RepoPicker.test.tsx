/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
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
  }),
  useGitHubRepos: () => ({
    data: github.repos,
    isError: false,
    isPending: false,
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
    expect(input).toHaveAttribute("aria-autocomplete", "list")
    expect(input).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("listbox")).toHaveAttribute(
      "id",
      input.getAttribute("aria-controls")
    )

    fireEvent.keyDown(input, { key: "ArrowDown" })
    const options = screen.getAllByRole("option")
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id)
    expect(options[0]).toHaveAttribute("aria-selected", "true")

    fireEvent.keyDown(input, { key: "ArrowDown" })
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id)
    expect(options[1]).toHaveAttribute("aria-selected", "true")

    fireEvent.keyDown(input, { key: "Enter" })
    expect(input).toHaveValue(github.repos[1].htmlUrl)
    expect(input).toHaveAttribute("aria-expanded", "false")
    expect(input).not.toHaveAttribute("aria-activedescendant")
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
    fireEvent.keyDown(input, { key: "ArrowDown" })
    parentKeyDown.mockClear()

    fireEvent.keyDown(input, { key: "Escape" })

    expect(input).toHaveAttribute("aria-expanded", "false")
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
    expect(toggle).not.toHaveAttribute("tabindex", "-1")
    expect(toggle).toHaveAttribute("aria-expanded", "false")

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")

    const pasted = "https://github.com/example/custom-repo"
    fireEvent.input(input, { target: { value: pasted } })
    expect(onChange).toHaveBeenLastCalledWith(pasted)
    expect(input).toHaveValue(pasted)
  })
})
