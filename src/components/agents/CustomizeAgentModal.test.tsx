import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { AppTranslationProvider } from "@/i18n"
import { PIXEL_COLORS, PIXEL_SHAPES } from "@/components/shell/PixelAvatar"
import {
  clearAgentsHomeSnapshot,
  clearAllAgentsHomeSnapshots,
  readAgentsHomeSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "@/lib/agentsHomeSnapshot"
import { CustomizeAgentModal } from "./CustomizeAgentModal"
import {
  closeCustomizeAgentModal,
  openCustomizeAgentModal,
} from "./customizeAgentModalState"

const mocks = vi.hoisted(() => ({
  activeKg: "",
  activeUid: "alice" as string | null,
  updateChatAgent: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  connectorConnections: [] as
    | Array<{
        provider: string
        name: string
        status: string
      }>
    | undefined,
  connectorConnectionsPending: false,
  connectorConnectionsFetching: false,
  connectorConnectionsSuccess: true,
}))

vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({
    currentUser: mocks.activeUid ? { uid: mocks.activeUid } : null,
  }),
}))

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorConnections: () => ({
    get data() {
      return mocks.connectorConnections
    },
    get isSuccess() {
      return mocks.connectorConnectionsSuccess
    },
    get isRefetchError() {
      return false
    },
    get isPending() {
      return mocks.connectorConnectionsPending
    },
    get isFetching() {
      return mocks.connectorConnectionsFetching
    },
  }),
}))

vi.mock("@/api/chatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chatAgents")>()),
  updateChatAgent: (...args: unknown[]) => mocks.updateChatAgent(...args),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.activeKg,
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

vi.mock("@/lib/interactive-overlay-root", async () => ({
  ...(await vi.importActual<typeof import("@/lib/interactive-overlay-root")>(
    "@/lib/interactive-overlay-root"
  )),
  getInteractiveOverlayRoot: () => document.body,
}))

const mainAgent: ChatAgent = {
  id: "main",
  kind: "main",
  name: "Main Ditto",
  mainThreadId: "main",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: new Date("2026-11-25T00:00:00Z"),
  metadata: {},
  connections: [],
}

const customAgent: ChatAgent = {
  id: "agent-research",
  kind: "chat",
  name: "Research Bot",
  mainThreadId: "agent-research",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 2,
  lastActivityAt: new Date("2026-11-25T00:00:00Z"),
  metadata: { avatar: { color: "sky", shape: "tall" } },
  connections: [],
}

describe("CustomizeAgentModal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    clearAllAgentsHomeSnapshots()
    mocks.activeKg = ""
    mocks.activeUid = "alice"
    mocks.connectorConnections = []
    mocks.connectorConnectionsPending = false
    mocks.connectorConnectionsFetching = false
    mocks.connectorConnectionsSuccess = true
    closeCustomizeAgentModal()
  })

  afterEach(() => {
    closeCustomizeAgentModal()
    cleanup()
  })

  function mountModal() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return {
      queryClient,
      ...render(() => (
        <QueryClientProvider client={queryClient}>
          <AppTranslationProvider>
            <CustomizeAgentModal />
          </AppTranslationProvider>
        </QueryClientProvider>
      )),
    }
  }

  it("renders all 7 Pixel shapes and 8 colors and lets the user rename and customize Main Ditto", async () => {
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...mainAgent,
        name: "Charles",
        metadata: { avatar: { color: "coral", shape: "ears" } },
      },
      err: null,
    })

    mountModal()
    openCustomizeAgentModal(mainAgent, { focusField: "avatar" })
    flush()

    expect(screen.getByTestId("customize-agent-modal")).toBeTruthy()
    for (const shape of PIXEL_SHAPES) {
      expect(screen.getByTestId(`pixel-shape-${shape}`)).toBeTruthy()
    }
    for (const color of PIXEL_COLORS) {
      expect(screen.getByTestId(`pixel-color-${color}`)).toBeTruthy()
    }

    // Default Main Ditto name input opens empty with placeholder ready to type.
    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(nameInput.value).toBe("")

    fireEvent.input(nameInput, { target: { value: "Charles" } })
    fireEvent.click(screen.getByTestId("pixel-shape-ears"))
    fireEvent.click(screen.getByTestId("pixel-color-coral"))
    flush()

    // Live preview reflects selected shape and color immediately.
    const previewPixel = screen
      .getByTestId("customize-agent-preview")
      .querySelector(".pixel-avatar")!
    expect(previewPixel.getAttribute("data-pixel-shape")).toBe("ears")
    expect(previewPixel.getAttribute("data-pixel-color")).toBe("coral")

    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "main",
      {
        name: "Charles",
        avatar: { color: "coral", shape: "ears" },
      },
      undefined
    )
    await waitFor(() =>
      expect(screen.queryByTestId("customize-agent-modal")).toBeNull()
    )
  })

  it("resets Main Ditto back to default name when cleared, and requires a non-empty name for custom agents", async () => {
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...mainAgent,
        name: "Main Ditto",
        metadata: { avatar: { color: "tide", shape: "round" } },
      },
      err: null,
    })

    mountModal()
    openCustomizeAgentModal(
      { ...mainAgent, name: "Jim" },
      { focusField: "name" }
    )
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(nameInput.value).toBe("Jim")

    fireEvent.input(nameInput, { target: { value: "   " } })
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "main",
      {
        name: "Main Ditto",
      },
      undefined
    )

    // Appearance-only edit on a custom agent sends only avatar (never overwrites name).
    mocks.updateChatAgent.mockClear()
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...customAgent,
        metadata: { avatar: { color: "violet", shape: "drop" } },
      },
      err: null,
    })
    openCustomizeAgentModal(customAgent, { focusField: "avatar" })
    flush()
    fireEvent.click(screen.getByTestId("pixel-color-violet"))
    fireEvent.click(screen.getByTestId("pixel-shape-drop"))
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()
    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "agent-research",
      { avatar: { color: "violet", shape: "drop" } },
      undefined
    )

    // Custom agent cannot be saved with an empty name.
    openCustomizeAgentModal(customAgent, { focusField: "name" })
    flush()
    const customInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(customInput.value).toBe("Research Bot")
    fireEvent.input(customInput, { target: { value: "  " } })
    flush()
    expect(
      (screen.getByTestId("customize-agent-save") as HTMLButtonElement).disabled
    ).toBe(true)
  })

  it("customizes a fresh Space fallback Main using its own Space kgId", async () => {
    const spaceKg = "app_work_user1"
    const fallbackSpaceMain: ChatAgent = {
      ...mainAgent,
      id: "main",
      name: "",
      mainThreadId: "",
      kgId: spaceKg,
    }
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...fallbackSpaceMain,
        id: `main:${spaceKg}`,
        mainThreadId: `main:${spaceKg}`,
        name: "Work Ditto",
        metadata: { avatar: { color: "amber", shape: "drop" } },
      },
      err: null,
    })

    mountModal()
    openCustomizeAgentModal(fallbackSpaceMain, { focusField: "avatar" })
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    expect(nameInput.value).toBe("")
    fireEvent.input(nameInput, { target: { value: "Work Ditto" } })
    fireEvent.click(screen.getByTestId("pixel-color-amber"))
    fireEvent.click(screen.getByTestId("pixel-shape-drop"))
    flush()

    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "main",
      {
        name: "Work Ditto",
        avatar: { color: "amber", shape: "drop" },
      },
      spaceKg
    )
  })

  it("persists an in-flight rename only to the originating account snapshot if the active account changes mid-request", async () => {
    writeAgentsHomeDirectorySnapshot("alice", "", {
      agents: [{ ...mainAgent, name: "Alice Main" }],
      agentsTotal: 1,
      agentNextCursor: "",
    })
    writeAgentsHomeDirectorySnapshot("bob", "", {
      agents: [{ ...mainAgent, name: "Bob Main" }],
      agentsTotal: 1,
      agentNextCursor: "",
    })

    let resolveSave!: (value: { ok: ChatAgent; err: null }) => void
    mocks.updateChatAgent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )

    mocks.activeUid = "alice"
    mountModal()
    openCustomizeAgentModal(mainAgent, { focusField: "name" })
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    fireEvent.input(nameInput, { target: { value: "Jarvis" } })
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(resolveSave).toBeTypeOf("function"))

    // Account switches to Bob before Alice's mutation finishes.
    mocks.activeUid = "bob"
    resolveSave({
      ok: { ...mainAgent, name: "Jarvis" },
      err: null,
    })

    await waitFor(() =>
      expect(screen.queryByTestId("customize-agent-modal")).toBeNull()
    )

    expect(readAgentsHomeSnapshot("alice", "")?.agents?.[0]?.name).toBe(
      "Jarvis"
    )
    expect(readAgentsHomeSnapshot("bob", "")?.agents?.[0]?.name).toBe(
      "Bob Main"
    )
  })

  it("does not recreate a cleared home snapshot if sign-out clears it while a rename is in flight", async () => {
    writeAgentsHomeDirectorySnapshot("alice", "", {
      agents: [{ ...mainAgent, name: "Alice Main" }],
      agentsTotal: 1,
      agentNextCursor: "",
    })

    let resolveSave!: (value: { ok: ChatAgent; err: null }) => void
    mocks.updateChatAgent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )

    mocks.activeUid = "alice"
    mountModal()
    openCustomizeAgentModal(mainAgent, { focusField: "name" })
    flush()

    const nameInput = screen.getByTestId(
      "customize-agent-name-input"
    ) as HTMLInputElement
    fireEvent.input(nameInput, { target: { value: "Jarvis" } })
    flush()
    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(resolveSave).toBeTypeOf("function"))

    // Sign-out clears Alice's snapshot while the rename is still in flight.
    mocks.activeUid = null
    clearAgentsHomeSnapshot("alice")
    resolveSave({
      ok: { ...mainAgent, name: "Jarvis" },
      err: null,
    })

    await waitFor(() =>
      expect(screen.queryByTestId("customize-agent-modal")).toBeNull()
    )

    expect(readAgentsHomeSnapshot("alice", "")).toBeNull()
  })

  it("saves per-agent automatic recall and connected app context settings", async () => {
    mocks.connectorConnections = [
      { provider: "whatsapp", name: "WhatsApp", status: "active" },
      { provider: "telegram", name: "Telegram", status: "active" },
    ]
    mocks.updateChatAgent.mockResolvedValue({
      ok: {
        ...customAgent,
        metadata: {
          ...customAgent.metadata,
          memory: {
            automaticRecall: true,
            chatAppRecall: { mode: "custom", providers: ["whatsapp"] },
          },
        },
      },
      err: null,
    })

    mountModal()
    openCustomizeAgentModal(customAgent)
    flush()

    fireEvent.click(screen.getByRole("checkbox", { name: "WhatsApp" }))
    flush()

    fireEvent.click(screen.getByTestId("customize-agent-save"))
    flush()

    await waitFor(() => expect(mocks.updateChatAgent).toHaveBeenCalledOnce())
    expect(mocks.updateChatAgent).toHaveBeenCalledWith(
      "agent-research",
      {
        memory: {
          automaticRecall: true,
          chatAppRecall: { mode: "custom", providers: ["whatsapp"] },
        },
      },
      undefined
    )
  })

  it("does not show the empty connected-apps message while the initial connections fetch is pending", () => {
    mocks.connectorConnections = undefined
    mocks.connectorConnectionsPending = true
    mocks.connectorConnectionsFetching = true
    mocks.connectorConnectionsSuccess = false

    mountModal()
    openCustomizeAgentModal(customAgent)
    flush()

    expect(screen.getByTestId("customize-agent-chat-apps-loading")).toBeTruthy()
    expect(screen.queryByText(/No chat apps connected yet/i)).toBeNull()
  })

  it("shows the empty connected-apps state when the connections query is disabled and idle", () => {
    mocks.connectorConnections = undefined
    mocks.connectorConnectionsPending = true
    mocks.connectorConnectionsFetching = false
    mocks.connectorConnectionsSuccess = false

    mountModal()
    openCustomizeAgentModal(customAgent)
    flush()

    expect(screen.queryByTestId("customize-agent-chat-apps-loading")).toBeNull()
    expect(screen.getByText(/No chat apps connected yet/i)).toBeTruthy()
  })
})
