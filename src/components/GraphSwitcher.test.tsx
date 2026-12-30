import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { setTestFlags } from "@/test/featureFlags"

vi.mock("@/lib/hotkeys", () => ({ createHotkey: vi.fn() }))

const directory = vi.hoisted(() => ({
  graphs: [] as AccessibleKnowledgeGraph[],
}))

const graph = (
  overrides: Partial<AccessibleKnowledgeGraph>
): AccessibleKnowledgeGraph => ({
  alias: "main",
  kgID: "",
  isMain: false,
  isCompanyMain: false,
  appID: "",
  graphSlug: "",
  mode: "personal",
  role: "owner",
  canRead: true,
  canWrite: true,
  name: "",
  owned: true,
  ...overrides,
})

vi.mock("@/hooks/useWorkspaceDirectory", async () => ({
  ...(await vi.importActual<typeof import("@/hooks/useWorkspaceDirectory")>(
    "@/hooks/useWorkspaceDirectory"
  )),
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => directory.graphs.find((entry) => entry.isMain),
    workspaces: () => directory.graphs,
    error: () => null,
    isFetching: () => false,
    isPending: () => false,
    refetch: vi.fn(),
    selectWorkspace: vi.fn(),
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openTodoBoard: vi.fn() }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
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

import SpaceSwitcherDialog from "@/components/spaces/SpaceSwitcherDialog"
import { toast } from "@/lib/toast"
import GraphSwitcher from "./GraphSwitcher"

beforeEach(() => {
  directory.graphs = [
    graph({ isMain: true }),
    graph({ alias: "work", kgID: "app_work", name: "Work" }),
  ]
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setTestFlags({})
  localStorage.clear()
})

// restoreFocusAfterModalClose only focuses a target with layout, and jsdom
// lays nothing out.
function giveElementsLayout() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 120, 32)
  )
}

const openSwitcher = async () => {
  const trigger = screen.getByRole("button", { name: /Space: Personal Space/i })
  fireEvent.click(trigger)
  flush()
  return {
    trigger,
    dialog: await screen.findByRole("dialog", { name: "Switch Space" }),
  }
}

describe("GraphSwitcher", () => {
  it("opens a modal dialog, closes on Escape, and restores trigger focus", async () => {
    giveElementsLayout()
    render(() => <GraphSwitcher />)
    const { trigger, dialog } = await openSwitcher()
    expect(dialog).toHaveAttribute("aria-modal", "true")
    fireEvent.keyDown(dialog, { key: "Escape" })
    flush()

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("restores safe focus when what held the trigger has closed", async () => {
    giveElementsLayout()
    // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
    let menu: HTMLDivElement | undefined
    render(() => (
      <>
        <button type="button" data-modal-return-focus-default="true">
          Open menu
        </button>
        <div ref={menu}>
          <GraphSwitcher />
        </div>
      </>
    ))
    const { dialog } = await openSwitcher()
    menu?.setAttribute("inert", "")
    fireEvent.keyDown(dialog, { key: "Escape" })
    flush()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Open menu" })).toHaveFocus()
    )
  })

  it("dismisses from the backdrop without activating underlying UI", async () => {
    const underlying = vi.fn()
    render(() => (
      <>
        <button type="button" onClick={underlying}>
          Underlying action
        </button>
        <GraphSwitcher />
      </>
    ))
    await openSwitcher()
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
})

describe("SpaceSwitcherDialog from the shortcut", () => {
  it("gives focus back to where the person was typing, and says where they are now", async () => {
    giveElementsLayout()
    const field = document.createElement("textarea")
    document.body.append(field)
    field.focus()
    const onClose = vi.fn()
    render(() => <SpaceSwitcherDialog announce onClose={onClose} />)

    await screen.findByRole("dialog", { name: "Switch Space" })
    fireEvent.click(await screen.findByRole("option", { name: "Work" }))
    flush()

    expect(onClose).toHaveBeenCalledOnce()
    expect(toast.success).toHaveBeenCalledWith("Switched to Work")
    await waitFor(() => expect(field).toHaveFocus())
    field.remove()
  })
})
