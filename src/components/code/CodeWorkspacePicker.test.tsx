import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { expect, it, vi } from "vitest"
import { CodeWorkspacePicker } from "./CodeWorkspacePicker"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => null, accountScopedStateVersion: () => 0 }),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubRepos: () => ({ status: "pending", fetchStatus: "fetching" }),
}))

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
