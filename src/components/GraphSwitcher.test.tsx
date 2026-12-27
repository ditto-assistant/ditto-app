import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { createStore } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"

vi.mock("@/lib/hotkeys", () => ({ createHotkey: vi.fn() }))

let accessibleQueryOverride: (() => Record<string, unknown>) | undefined
let authUserAccessor = () => ({ uid: "me" })

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () =>
    accessibleQueryOverride?.() ?? {
      isLoading: false,
      isPending: false,
      isSuccess: true,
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
          {
            alias: "omniaura/ditto/subnet",
            kgID: "subnet-kg",
            isMain: false,
            isCompanyMain: false,
            appID: "subnet",
            graphSlug: "subnet",
            graphPath: "ditto/subnet",
            mode: "company",
            role: "owner",
            canRead: true,
            canWrite: true,
            name: "subnet",
            owned: false,
            companyID: "company-id",
            companySlug: "omniaura",
            companyName: "Omni Aura",
          },
          {
            alias: "omniaura/ditto",
            kgID: "ditto-kg",
            isMain: false,
            isCompanyMain: false,
            appID: "ditto",
            graphSlug: "ditto",
            graphPath: "ditto",
            mode: "company",
            role: "owner",
            canRead: true,
            canWrite: true,
            name: "ditto",
            owned: false,
            companyID: "company-id",
            companySlug: "omniaura",
            companyName: "Omni Aura",
          },
        ],
      },
    },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: authUserAccessor }),
}))

vi.mock("@/hooks/useCompanies", () => ({
  useCompanies: () => ({
    isLoading: false,
    isPending: false,
    isSuccess: true,
    data: { companies: [] },
  }),
}))

// Every flag off unless a test sets it (setTestFlags).
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useAppStore", () => ({
  useCreateSpace: () => ({
    isPending: false,
    isSuccess: true,
    mutate: vi.fn(),
  }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isLoading: false,
    isPending: false,
    isSuccess: true,
    data: {},
  }),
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
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

import GraphSwitcher, {
  dismissGraphSwitcherFromBackdrop,
} from "./GraphSwitcher"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setTestFlags({})
  accessibleQueryOverride = undefined
  authUserAccessor = () => ({ uid: "me" })
})

// restoreFocusAfterModalClose only focuses a target with layout, and jsdom
// lays nothing out.
function giveElementsLayout() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 120, 32)
  )
}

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

  it("opens as a palette with no trigger for the shortcut, and reports closing", async () => {
    giveElementsLayout()
    const field = document.createElement("textarea")
    document.body.append(field)
    field.focus()
    const onPaletteClose = vi.fn()
    render(() => <GraphSwitcher onPaletteClose={onPaletteClose} />)

    const dialog = await screen.findByRole("dialog", { name: "Switch Space" })
    expect(
      screen.queryByRole("button", { name: /Activate to switch/i })
    ).toBeNull()
    fireEvent.keyDown(dialog, { key: "Escape" })
    flush()

    expect(onPaletteClose).toHaveBeenCalled()
    await waitFor(() => expect(field).toHaveFocus())
    field.remove()
  })

  it("mounts as a modal dialog, closes on Escape, and restores trigger focus", async () => {
    giveElementsLayout()
    render(() => <GraphSwitcher />)
    const trigger = screen.getByRole("button", {
      name: /Space: Personal Space/i,
    })
    trigger.focus()
    fireEvent.click(trigger)
    flush()

    const dialog = screen.getByRole("dialog", { name: "Switch Space" })
    expect(dialog).toHaveAttribute("aria-modal", "true")
    fireEvent.keyDown(dialog, { key: "Escape" })
    flush()

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it("offers a discoverable Close button and restores trigger focus", async () => {
    giveElementsLayout()
    render(() => <GraphSwitcher />)
    const trigger = screen.getByRole("button", {
      name: /Space: Personal Space/i,
    })
    fireEvent.click(trigger)
    flush()
    const close = screen.getByRole("button", {
      name: "Close Space switcher",
    })
    expect(close).toBeVisible()
    fireEvent.click(close)
    flush()

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it("offers From a template only with space_templates, opening Spaces & sharing", async () => {
    const { requestSettings } = await import("@/hooks/useHomeScreen")
    vi.mocked(requestSettings).mockClear()
    giveElementsLayout()
    setTestFlags({})
    const first = render(() => <GraphSwitcher />)
    fireEvent.click(
      screen.getByRole("button", { name: /Space: Personal Space/i })
    )
    flush()
    expect(screen.getByRole("button", { name: /New Space/ })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /From a template/ })).toBeNull()
    first.unmount()

    setTestFlags({ space_templates: true })
    render(() => <GraphSwitcher />)
    fireEvent.click(
      screen.getByRole("button", { name: /Space: Personal Space/i })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: /From a template/ }))
    flush()
    expect(requestSettings).toHaveBeenCalledWith("groups")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("renders nested company Spaces with parent-first indentation and context", () => {
    render(() => <GraphSwitcher />)
    fireEvent.click(
      screen.getByRole("button", { name: /Space: Personal Space/i })
    )
    flush()

    const companyHeading = screen.getByText("Omni Aura")
    const ditto = screen.getByRole("button", { name: "ditto" })
    const subnet = screen.getByRole("button", {
      name: /subnet.*Inside ditto/i,
    })

    expect(companyHeading.compareDocumentPosition(ditto)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(ditto.compareDocumentPosition(subnet)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(ditto).toHaveStyle({ paddingLeft: "0.625rem" })
    expect(subnet).toHaveStyle({ paddingLeft: "1.75rem" })
    expect(within(subnet).getByText("Inside ditto")).toBeVisible()
  })

  it.each([false, true])(
    "keeps a custom Main Space name distinct from Personal Space (company main=%s)",
    (isCompanyMain) => {
      const main = {
        alias: "main",
        kgID: "",
        isMain: true,
        appID: "",
        canRead: true,
        canWrite: true,
        name: "",
        owned: true,
      }
      accessibleQueryOverride = () => ({
        isLoading: false,
        isPending: false,
        isSuccess: true,
        data: {
          knowledgeGraphs: [
            main,
            {
              ...main,
              alias: "custom-space",
              kgID: "app_custom_owner",
              appID: "custom-space",
              isMain: false,
              isCompanyMain,
              mode: isCompanyMain ? "company" : "personal",
              companyID: isCompanyMain ? "company-1" : undefined,
              companyName: isCompanyMain ? "Acme" : undefined,
              name: "Main Space",
            },
          ],
        },
      })
      render(() => <GraphSwitcher />)
      fireEvent.click(
        screen.getByRole("button", { name: /Space: Personal Space/i })
      )
      flush()

      const dialog = within(
        screen.getByRole("dialog", { name: "Switch Space" })
      )
      expect(
        dialog.getByRole("button", { name: /^Personal Space/ })
      ).toBeVisible()
      expect(dialog.getByRole("button", { name: "Main Space" })).toBeVisible()
    }
  )

  it.each([
    ["inert", ""],
    ["aria-hidden", "true"],
  ])(
    "closes a transient parent modal before opening and restores safe focus (%s)",
    async (attr, value) => {
      // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
      let parent: HTMLDivElement | undefined
      const onBeforeOpen = vi.fn(() => parent?.setAttribute(attr, value))
      giveElementsLayout()

      render(() => (
        <>
          <button type="button" data-modal-return-focus-default="true">
            Open menu
          </button>
          <div
            ref={(element) => {
              parent = element
            }}
          >
            <GraphSwitcher onBeforeOpen={onBeforeOpen} />
          </div>
        </>
      ))

      const trigger = screen.getByRole("button", {
        name: /Space: Personal Space/i,
      })
      fireEvent.click(trigger)
      flush()

      expect(onBeforeOpen).toHaveBeenCalledOnce()
      const dialog = screen.getByRole("dialog", { name: "Switch Space" })
      fireEvent.keyDown(dialog, { key: "Escape" })
      flush()

      const fallback = screen.getByRole("button", { name: "Open menu" })
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(fallback))
    }
  )

  it("returns focus to the trigger when the document root was focused", async () => {
    giveElementsLayout()
    const root = document.documentElement
    root.tabIndex = -1
    try {
      render(() => <GraphSwitcher />)
      root.focus()
      expect(document.activeElement).toBe(root)

      const trigger = screen.getByRole("button", {
        name: /Space: Personal Space/i,
      })
      fireEvent.click(trigger)
      flush()
      const dialog = screen.getByRole("dialog", { name: "Switch Space" })
      fireEvent.keyDown(dialog, { key: "Escape" })
      flush()

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(trigger))
    } finally {
      root.removeAttribute("tabindex")
    }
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
    fireEvent.click(
      screen.getByRole("button", { name: /Space: Personal Space/i })
    )
    flush()
    // The shared Dialog owns the backdrop.
    const backdrop = document.querySelector<HTMLElement>(
      "[data-slot='dialog-overlay']"
    )
    expect(backdrop).not.toBeNull()
    // Kobalte attaches its outside-pointer listener after the open settles.
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.pointerDown(backdrop!, { button: 0, pointerType: "mouse" })
    flush()

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(underlying).not.toHaveBeenCalled()
  })

  it("keeps an open row's alias, focus, and scroll through same-group insertion and refresh", async () => {
    const main = {
      alias: "main",
      kgID: "",
      isMain: true,
      appID: "",
      canRead: true,
      canWrite: true,
      name: "",
      owned: false,
    }
    const shared = {
      alias: "team-shared",
      kgID: "team-kg",
      isMain: false,
      appID: "team-app",
      canRead: true,
      canWrite: true,
      name: "Team shared",
      owned: false,
      mode: "shared" as const,
      role: "editor" as const,
    }
    const inserted = {
      alias: "new-team-shared",
      kgID: "new-team-kg",
      isMain: false,
      appID: "team-app",
      canRead: true,
      canWrite: true,
      name: "Inserted shared",
      owned: false,
      mode: "shared" as const,
      role: "editor" as const,
    }
    const [query, setQuery] = createStore({
      isLoading: false,
      isPending: false,
      isSuccess: true,
      isError: false,
      error: undefined as unknown,
      data: { knowledgeGraphs: [main, shared] },
    })
    const [authUser, setAuthUser] = createSignal({ uid: "user-a" })
    accessibleQueryOverride = () => query
    authUserAccessor = authUser

    render(() => <GraphSwitcher />)
    fireEvent.click(
      screen.getByRole("button", { name: /Space: Personal Space/i })
    )
    flush()

    const dialog = screen.getByRole("dialog", { name: "Switch Space" })
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByPlaceholderText("Search Spaces…")
      )
    )
    const results = dialog.querySelector(".overflow-y-auto") as HTMLDivElement
    const sharedRow = screen.getByRole("button", { name: "Team shared" })
    results.scrollTop = 48
    sharedRow.focus({ preventScroll: true })
    expect(document.activeElement).toBe(sharedRow)

    setQuery((draft) => {
      draft.isPending = true
    })
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Team shared" })).toBe(
        sharedRow
      )
      expect(results.scrollTop).toBe(48)
      expect(document.activeElement).toBe(sharedRow)
    })

    setQuery((draft) => {
      draft.isPending = false
    })
    setQuery((draft) => {
      draft.data = {
        // Fresh objects from a successful refetch insert a sibling ahead of the
        // focused row in the same group. Index reconciliation would mutate the
        // retained row into `inserted` before alias reconciliation can preserve it.
        knowledgeGraphs: [
          { ...main },
          { ...inserted },
          { ...shared, name: "Team shared refreshed" },
        ],
      }
    })
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Inserted shared" })).not.toBe(
        sharedRow
      )
      expect(
        screen.getByRole("button", { name: "Team shared refreshed" })
      ).toBe(sharedRow)
      expect(results.scrollTop).toBe(48)
      expect(document.activeElement).toBe(sharedRow)
    })

    setQuery((draft) => {
      draft.data = { knowledgeGraphs: [main] }
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Team shared refreshed" })
      ).toBeNull()
    )

    // A signed-in identity change must fail closed before the next list arrives.
    setAuthUser({ uid: "user-b" })
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Personal Space" })
      ).toBeNull()
    )
  })
})

it.each([false, true])(
  "changes graph and reports success only after leaving is allowed (%s)",
  async (allowed) => {
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    const { setActiveGraphAlias } = await import("@/hooks/activeGraphParam")
    const { toast } = await import("@/lib/toast")
    vi.mocked(setActiveGraphAlias).mockClear()
    vi.mocked(toast.success).mockClear()
    render(() => <GraphSwitcher />)
    fireEvent.click(
      screen.getByRole("button", { name: /Space: Personal Space/i })
    )
    flush()
    let resolve!: (value: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => pending,
    })
    try {
      fireEvent.click(screen.getByRole("button", { name: "ditto" }))
      flush()
      expect(setActiveGraphAlias).not.toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
      expect(screen.getByRole("dialog", { name: "Switch Space" })).toBeVisible()
      resolve(allowed)
      await pending
      flush()
      expect(setActiveGraphAlias).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(toast.success).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(
        screen.queryByRole("dialog", { name: "Switch Space" }) !== null
      ).toBe(!allowed)
    } finally {
      unregister()
    }
  }
)
