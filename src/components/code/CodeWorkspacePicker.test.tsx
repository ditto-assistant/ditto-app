import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { CodeWorkspacePicker } from "./CodeWorkspacePicker"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => null, accountScopedStateVersion: () => 0 }),
}))
const github = vi.hoisted(() => ({
  query: { status: "pending", fetchStatus: "fetching" } as {
    status: string
    fetchStatus: string
    data?: unknown[]
  },
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubRepos: () => github.query,
}))
afterEach(() => {
  github.query = { status: "pending", fetchStatus: "fetching" }
})

it("closes the repository search on one Escape during hydration", async () => {
  const onChange = vi.fn()
  render(() => (
    <CodeWorkspacePicker
      value={{ repos: [] }}
      pinned={[]}
      githubReady
      onChange={onChange}
    />
  ))
  const trigger = screen.getByTestId("code-workspace-picker")
  trigger.focus()
  fireEvent.click(trigger)
  flush()
  const search = await screen.findByRole("combobox")
  fireEvent.keyDown(search, { key: "Escape" })
  flush()
  await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "false"))
  expect(onChange).not.toHaveBeenCalled()
})

it("does not announce a missing option or clear on unmatched Enter", async () => {
  const onChange = vi.fn()
  render(() => (
    <CodeWorkspacePicker
      value={{ repos: [] }}
      pinned={[]}
      githubReady={false}
      onChange={onChange}
    />
  ))
  fireEvent.click(screen.getByTestId("code-workspace-picker"))
  flush()
  const search = await screen.findByRole("combobox")
  fireEvent.input(search, { target: { value: "zzzero123xyz" } })
  flush()
  expect(screen.getByText(/No matching repositories/)).toBeInTheDocument()
  expect(search).not.toHaveAttribute("aria-activedescendant")
  fireEvent.keyDown(search, { key: "Enter" })
  fireEvent.keyDown(search, { key: "ArrowUp" })
  flush()
  fireEvent.keyDown(search, { key: "Enter", isComposing: true })
  expect(onChange).not.toHaveBeenCalled()
})

it("says when repositories are hidden, and finds them by typing", async () => {
  github.query = {
    status: "success",
    fetchStatus: "idle",
    data: Array.from({ length: 60 }, (_, index) => ({
      id: index + 1,
      name: `repo-${index + 1}`,
      fullName: `acme/repo-${index + 1}`,
      htmlUrl: `https://github.com/acme/repo-${index + 1}`,
      private: false,
      language: "",
    })),
  }
  render(() => (
    <CodeWorkspacePicker
      value={{ repos: ["https://github.com/acme/repo-1"] }}
      pinned={[]}
      githubReady
      onChange={vi.fn()}
    />
  ))
  fireEvent.click(screen.getByTestId("code-workspace-picker"))
  flush()
  const search = await screen.findByRole("combobox")
  // The selected repository leads the list and is not counted as hidden.
  expect(screen.getAllByTestId("code-workspace-option")).toHaveLength(51)
  expect(screen.getByTestId("code-workspace-more")).toHaveTextContent(
    "9 more. Type to narrow the list."
  )

  fireEvent.input(search, { target: { value: "repo-60" } })
  flush()
  expect(screen.getAllByTestId("code-workspace-option")).toHaveLength(1)
  expect(screen.queryByTestId("code-workspace-more")).toBeNull()
})
