import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    isLoading: false,
    isPending: false,
    data: {
      knowledgeGraphs: [
        {
          alias: "main",
          kgID: "",
          isMain: true,
          appID: "",
          canRead: true,
          canWrite: true,
          name: "",
          owned: false,
        },
      ],
    },
  }),
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => ({
    isLoading: false,
    isPending: false,
    data: { companies: [] },
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))
vi.mock("@/hooks/useAppStore", () => ({
  useCreateDedicatedGraph: () => ({ isPending: false, mutateAsync: vi.fn() }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isLoading: false, isPending: false, data: {} }),
}))
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => "main",
  graphAliasMatches: (candidate: string, requested: string) =>
    candidate === requested,
  setActiveGraphAlias: vi.fn(),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

import GraphSwitcher, {
  dismissGraphSwitcherFromBackdrop,
} from "./GraphSwitcher"

afterEach(cleanup)

describe("GraphSwitcher backdrop dismissal", () => {
  it("consumes pointer-down before closing so taps cannot activate the page below", () => {
    const event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }
    const close = vi.fn()

    dismissGraphSwitcherFromBackdrop(event, close)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(event.preventDefault.mock.invocationCallOrder[0]).toBeLessThan(
      close.mock.invocationCallOrder[0]
    )
  })

  it("mounts as a modal dialog, closes on Escape, and restores trigger focus", async () => {
    render(() => <GraphSwitcher />)
    const trigger = screen.getByRole("button", {
      name: /Ditto: Main memory/i,
    })
    trigger.focus()
    fireEvent.click(trigger)

    const dialog = screen.getByRole("dialog", { name: "Switch Ditto" })
    expect(dialog).toHaveAttribute("aria-modal", "true")
    fireEvent.keyDown(dialog, { key: "Escape" })

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it("offers a discoverable Close button and restores trigger focus", async () => {
    render(() => <GraphSwitcher />)
    const trigger = screen.getByRole("button", {
      name: /Ditto: Main memory/i,
    })
    fireEvent.click(trigger)
    const close = screen.getByRole("button", {
      name: "Close Ditto switcher",
    })
    expect(close).toBeVisible()
    fireEvent.click(close)

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it("closes a transient parent modal before opening and restores safe focus", async () => {
    // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
    let parent: HTMLDivElement | undefined
    const onBeforeOpen = vi.fn(() => parent?.setAttribute("inert", ""))

    render(() => (
      <>
        <button type="button" data-modal-return-focus-default="true">
          Open menu
        </button>
        <div ref={parent}>
          <GraphSwitcher onBeforeOpen={onBeforeOpen} />
        </div>
      </>
    ))

    const trigger = screen.getByRole("button", {
      name: /Ditto: Main memory/i,
    })
    fireEvent.click(trigger)

    expect(onBeforeOpen).toHaveBeenCalledOnce()
    const dialog = screen.getByRole("dialog", { name: "Switch Ditto" })
    fireEvent.keyDown(dialog, { key: "Escape" })

    const fallback = screen.getByRole("button", { name: "Open menu" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(fallback))
  })

  it("dismisses a mounted backdrop without activating underlying UI", async () => {
    const underlying = vi.fn()
    render(() => (
      <>
        <button type="button" onClick={underlying}>
          Underlying action
        </button>
        <GraphSwitcher />
      </>
    ))
    fireEvent.click(screen.getByRole("button", { name: /Ditto: Main memory/i }))
    const backdrop = screen.getByTestId("graph-switcher-backdrop")
    fireEvent.pointerDown(backdrop)

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(underlying).not.toHaveBeenCalled()
  })
})
