import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  alias: "nope-graph",
  space: undefined as
    | { appID: string; name: string; canRestore: boolean }
    | undefined,
  checking: false,
  failed: false,
  retry: vi.fn(),
  restore: vi.fn(),
  setActiveGraphAlias: vi.fn(),
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => mocks.alias,
  setActiveGraphAlias: mocks.setActiveGraphAlias,
}))

vi.mock("@/hooks/useSpaceArchive", () => ({
  useActiveArchivedSpaceLookup: () => ({
    space: () => mocks.space,
    checking: () => mocks.checking,
    failed: () => mocks.failed,
    retry: mocks.retry,
  }),
  useRestoreSpace: () => ({ isPending: false, mutate: mocks.restore }),
}))

vi.mock("@/api/spaceArchive", () => ({
  archivedSpaceLabel: (space: { name: string }) => space.name,
}))

import UnavailableSpaceState from "./UnavailableSpaceState"

describe("UnavailableSpaceState", () => {
  beforeEach(() => {
    mocks.space = undefined
    mocks.checking = false
    mocks.failed = false
    mocks.retry.mockReset()
    mocks.restore.mockReset().mockResolvedValue(undefined)
    mocks.setActiveGraphAlias.mockReset()
  })

  it("says the Space is unavailable and offers the way back to Personal Space", () => {
    render(() => <UnavailableSpaceState />)
    expect(screen.getByRole("status")).toHaveTextContent("Unavailable Space")
    expect(screen.getByRole("status")).toHaveTextContent(
      "It may have been removed, or you no longer have access to it."
    )
    expect(screen.queryByText(/nope-graph/)).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Switch to Personal Space" })
    )
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
  })

  it("does not call the Space unavailable while the archive check runs", () => {
    mocks.checking = true
    render(() => <UnavailableSpaceState />)
    expect(screen.getByRole("status")).toHaveTextContent("Checking workspace…")
    expect(screen.queryByText("Unavailable Space")).toBeNull()
  })

  it("names an archived Space and lets a manager restore it", () => {
    mocks.space = { appID: "app-1", name: "Launch QA", canRestore: true }
    render(() => <UnavailableSpaceState />)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Launch QA is archived"
    )
    fireEvent.click(screen.getByRole("button", { name: "Restore Space" }))
    expect(mocks.restore).toHaveBeenCalledWith({
      appID: "app-1",
      label: "Launch QA",
      alias: "nope-graph",
    })
    expect(
      screen.getByRole("button", { name: "Switch to Personal Space" })
    ).toBeInTheDocument()
  })

  it("offers a retry when the archive check failed", () => {
    mocks.failed = true
    render(() => <UnavailableSpaceState />)
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.retry).toHaveBeenCalledTimes(1)
  })

  it("lands keyboard focus on the new view's heading after switching", async () => {
    const [missing, setMissing] = createSignal(true)
    mocks.setActiveGraphAlias.mockImplementation(() => setMissing(false))
    render(() => (
      <Show
        when={missing()}
        fallback={
          <h2 id="storage-file-heading" tabindex="-1">
            Personal Space
          </h2>
        }
      >
        <UnavailableSpaceState />
      </Show>
    ))
    const button = screen.getByRole("button", {
      name: "Switch to Personal Space",
    })
    button.focus()
    fireEvent.click(button)
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        document.getElementById("storage-file-heading")
      )
    )
  })

  it("leaves focus alone once the user presses a key", async () => {
    const [missing, setMissing] = createSignal(true)
    mocks.setActiveGraphAlias.mockImplementation(() => setMissing(false))
    render(() => (
      <Show
        when={missing()}
        fallback={
          <h2 id="storage-file-heading" tabindex="-1">
            Personal Space
          </h2>
        }
      >
        <UnavailableSpaceState />
      </Show>
    ))
    const button = screen.getByRole("button", {
      name: "Switch to Personal Space",
    })
    button.focus()
    fireEvent.click(button)
    fireEvent.keyDown(window, { key: "Tab" })
    // Let the watch run several frames after the swap.
    for (let frame = 0; frame < 5; frame++) {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
    }
    expect(document.activeElement).toBe(document.body)
  })
})
