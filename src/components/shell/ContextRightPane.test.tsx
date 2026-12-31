import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import type { ChatContact } from "./chatContacts"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  rightPaneTab,
  rightSidebarDirectPreview,
  rightSidebarFullscreen,
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarDirectPreview,
  setRightSidebarFullscreen,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import ContextRightPane from "./ContextRightPane"
import type { JSX } from "@solidjs/web"

type PreviewTarget = {
  artifactId: string
  agentId: string
  artifact: null
  inChatDetails?: boolean
} | null
const mocks = vi.hoisted(() => ({
  showList: vi.fn(),
  contact: (() => undefined) as () => ChatContact | undefined,
  previewTarget: (() => null) as () => PreviewTarget,
  setPreviewTarget: (() => {}) as (value: PreviewTarget) => void,
  activeThreadId: null as string | null,
  desktop: false,
}))

vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => ({
    previewTarget: () => mocks.previewTarget(),
    showList: mocks.showList,
    noteOpenedArtifact: vi.fn(),
  }),
}))
vi.mock("@/components/files/FilePreview", () => ({
  default: (props: {
    onBack?: () => void
    dismissStyle?: "back" | "close"
    onFullscreenChange?: (fullscreen: boolean) => void
    onOpenInLibrary?: () => void
  }) => (
    <section
      aria-label="File preview"
      data-dismiss-style={props.dismissStyle ?? "back"}
    >
      <input aria-label="Unsaved file draft" />
      <button onClick={props.onBack}>Close file preview</button>
      <button onClick={() => props.onFullscreenChange?.(true)}>
        Mock enter fullscreen
      </button>
      <button onClick={props.onOpenInLibrary}>Mock open in library</button>
    </section>
  ),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => mocks.activeThreadId }),
}))
vi.mock("@/hooks/useMediaQuery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useMediaQuery")>()),
  useMediaQuery: () => () => mocks.desktop,
}))
vi.mock("@/components/agents/OwnerAccountNotice", () => ({
  SharedAgentAccountNotice: () => <p role="note" />,
}))
vi.mock("./ChatMemorySavingToggle", () => ({ default: () => null }))
vi.mock("./CloudComputerRow", () => ({ default: () => null }))
vi.mock("./ThreadSubagents", () => ({ default: () => null }))
vi.mock("./ChatSearchMedia", () => ({
  default: (props: { threadId: string }) => (
    <>
      <section aria-label="Search this chat" data-thread={props.threadId} />
      <section aria-label="Conversation context">
        <input aria-label="Retained context control" />
        <button
          onClick={() =>
            mocks.setPreviewTarget({
              artifactId: "conversation-file",
              agentId: "main",
              artifact: null,
            })
          }
        >
          Open conversation file
        </button>
      </section>
    </>
  ),
}))
vi.mock("./ConversationContext", () => ({
  ConversationMemories: () => (
    <details>
      <summary>Memories used 1</summary>
    </details>
  ),
}))
vi.mock("./useActiveChatContact", () => ({
  useActiveChatContact: () => () => mocks.contact(),
}))
vi.mock("./ChatContactsSidebar", () => ({
  default: (props: {
    detailContactId?: string
    embeddedDetails?: boolean
    contextContent?: JSX.Element
    contextFooter?: JSX.Element
    onNavigate?: () => void
  }) => (
    <section
      aria-label="Contact details"
      data-contact-id={props.detailContactId}
      data-embedded={String(props.embeddedDetails)}
    >
      <Show when={props.detailContactId}>
        <button onClick={props.onNavigate}>Configure</button>
      </Show>
      {props.contextContent}
      <Show when={props.detailContactId}>
        <details>
          <summary>Assistant files</summary>
          <button
            onClick={() => {
              mocks.setPreviewTarget({
                artifactId: "contact-file",
                agentId: "main",
                artifact: null,
              })
              setRightPaneTab("files")
              props.onNavigate?.()
            }}
          >
            Open contact file
          </button>
        </details>
      </Show>
      {props.contextFooter}
    </section>
  ),
}))

const contactFixture = (kind: ChatContact["kind"] = "ditto"): ChatContact => ({
  id: "active-contact",
  kind,
  name: kind === "app" ? "Slack" : "Main Ditto",
  subtitle: "",
  status: "active",
  updatedAt: "2026-09-21T12:00:00Z",
  conversations: [],
})

describe("ContextRightPane", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const [preview, setPreview] = createSignal<PreviewTarget>(null)
    mocks.previewTarget = preview
    mocks.setPreviewTarget = (target) =>
      setPreview(target && { ...target, inChatDetails: true })
    mocks.contact = () => undefined
    mocks.desktop = false
    mocks.showList.mockImplementation(() => {
      setPreview(null)
      setRightSidebarOpen(false)
    })
    setRightPaneTab("files")
    setRightSidebarOpen(true)
  })

  it("opens one continuous overview without inspector tabs, About navigation or tasks", async () => {
    mocks.contact = () => contactFixture()
    render(() => <ContextRightPane />)
    const pane = screen.getByRole("complementary", { name: "Chat details" })
    expect(pane).toHaveAttribute("id", "v2-context-right-pane")
    expect(
      within(pane).getByRole("heading", { name: "Chat details" })
    ).toBeInTheDocument()
    const context = await screen.findByRole("region", {
      name: "Conversation context",
    })
    expect(context).toBeVisible()
    // The library can render before the lazy contact controls.
    expect(
      await screen.findByRole("button", { name: "Configure" })
    ).toBeVisible()
    expect(screen.queryByText("Other chats")).not.toBeInTheDocument()
    expect(screen.getByText("Assistant files")).toBeVisible()
    expect(
      screen.getByText("Memories used 1", { selector: "summary" })
    ).toBeVisible()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
    // Search and media for the open chat lead the overview (DITTO-1996).
    expect(
      within(pane).getByRole("region", { name: "Search this chat" })
    ).toHaveAttribute("data-thread", "main")
    expect(screen.queryByText("Tasks")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^About |Back to chat details/ })
    ).not.toBeInTheDocument()
  })

  it("carries the owner's account note only where the message field is covered", () => {
    mocks.desktop = true
    render(() => <ContextRightPane />)
    expect(screen.queryByRole("note")).toBeNull()
    setRightSidebarFullscreen(true)
    flush()
    expect(screen.getByRole("note")).toBeInTheDocument()
    setRightSidebarFullscreen(false)
    flush()
    expect(screen.queryByRole("note")).toBeNull()
  })

  it("carries the owner's account note on a phone", () => {
    render(() => <ContextRightPane />)
    expect(screen.getByRole("note")).toBeInTheDocument()
  })

  it("expands and restores the library in place", async () => {
    render(() => <ContextRightPane headerDrawer />)
    const overview = screen.getByRole("region", {
      name: "Chat details overview",
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand chat details" })
    )
    expect(rightSidebarFullscreen()).toBe(true)
    await fireEvent.click(
      screen.getByRole("button", { name: "Exit full view" })
    )
    expect(rightSidebarFullscreen()).toBe(false)
    expect(screen.getByRole("region", { name: "Chat details overview" })).toBe(
      overview
    )
  })

  it("offers no size control when it already fills the screen", () => {
    render(() => <ContextRightPane headerDrawer fullScreen />)
    expect(
      screen.queryByRole("button", { name: "Expand chat details" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Close chat details" })
    ).toBeVisible()
  })

  it("shows the chat overview with a Library preview still selected", async () => {
    mocks.previewTarget = () => ({
      artifactId: "library-file",
      agentId: "main",
      artifact: null,
    })
    render(() => <ContextRightPane headerDrawer />)
    expect(
      await screen.findByRole("region", { name: "Conversation context" })
    ).toBeVisible()
    expect(screen.queryByRole("region", { name: "File preview" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Expand chat details" })
    ).toBeVisible()
  })

  it.each(["contact", "agent-tasks"] as const)(
    "keeps legacy %s selection on the same continuous overview",
    async (selection) => {
      setRightPaneTab(selection)
      render(() => <ContextRightPane />)
      expect(
        await screen.findByRole("region", { name: "Conversation context" })
      ).toBeVisible()
      expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
      expect(screen.queryByText("Tasks")).not.toBeInTheDocument()
    }
  )

  it("retains the context while cold contact identity resolves", async () => {
    const [contact, setContact] = createSignal<ChatContact>()
    mocks.contact = contact
    render(() => <ContextRightPane />)
    const input = await screen.findByLabelText("Retained context control")
    await fireEvent.input(input, { target: { value: "Keep context" } })
    expect(
      screen.queryByRole("button", { name: "Configure" })
    ).not.toBeInTheDocument()
    setContact(contactFixture())
    flush()
    expect(
      screen.getByRole("button", { name: "Configure" })
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Retained context control")).toBe(input)
    expect(input).toHaveValue("Keep context")
  })

  it.each([false, true])(
    "restores file opener, scroll and mounted context after preview (header drawer: %s)",
    async (headerDrawer) => {
      mocks.contact = () => contactFixture()
      render(() => <ContextRightPane headerDrawer={headerDrawer} />)
      const opener = await screen.findByRole("button", {
        name: "Open conversation file",
      })
      const overview = screen.getByRole("region", {
        name: "Chat details overview",
      })
      const context = screen.getByLabelText("Retained context control")
      overview.scrollTop = 130
      fireEvent.scroll(overview)
      opener.focus()
      await fireEvent.click(opener)
      expect(screen.getByLabelText("Unsaved file draft")).toBeInTheDocument()
      expect(overview).toHaveAttribute("hidden")
      expect(overview).toHaveAttribute("inert")
      expect(context).toBeInTheDocument()
      overview.scrollTop = 0
      await fireEvent.click(
        screen.getByRole("button", { name: "Close file preview" })
      )
      await waitFor(() => expect(opener).toHaveFocus())
      expect(
        screen.getByRole("region", { name: "Chat details overview" })
      ).toBe(overview)
      expect(overview.scrollTop).toBe(130)
      expect(screen.getByLabelText("Retained context control")).toBe(context)
      expect(rightSidebarOpen()).toBe(true)
      expect(mocks.previewTarget()).toBeNull()
    }
  )

  it.each(["Close chat details", "Close file preview"])(
    "preserves a dirty preview when Stay blocks %s",
    async (label) => {
      const { registerSurfaceLeaveGuard } =
        await import("@/lib/surfaceLeaveGuard")
      mocks.setPreviewTarget({
        artifactId: "draft.md",
        agentId: "main",
        artifact: null,
      })
      render(() => <ContextRightPane />)
      const editor = screen.getByLabelText("Unsaved file draft")
      await fireEvent.input(editor, { target: { value: "Unsaved draft" } })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: async () => false,
      })
      try {
        fireEvent.click(screen.getByRole("button", { name: label }))
        await Promise.resolve()
        expect(mocks.showList).not.toHaveBeenCalled()
        expect(rightSidebarOpen()).toBe(true)
        expect(editor).toHaveValue("Unsaved draft")
      } finally {
        unregister()
      }
    }
  )

  it("waits for a dirty file decision before returning to retained context", async () => {
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    mocks.setPreviewTarget({
      artifactId: "draft.md",
      agentId: "main",
      artifact: null,
    })
    render(() => <ContextRightPane />)
    let resolve!: (allowed: boolean) => void
    const decision = new Promise<boolean>((done) => {
      resolve = done
    })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () => decision,
    })
    try {
      fireEvent.click(
        screen.getByRole("button", { name: "Close file preview" })
      )
      expect(mocks.showList).not.toHaveBeenCalled()
      expect(screen.getByLabelText("Unsaved file draft")).toBeInTheDocument()
      resolve(true)
      await decision
      expect(mocks.showList).toHaveBeenCalledOnce()
      expect(rightSidebarOpen()).toBe(true)
      expect(
        await screen.findByRole("region", { name: "Conversation context" })
      ).toBeVisible()
    } finally {
      unregister()
    }
  })

  it("closes for configuration navigation but keeps artifact navigation in the inspector", async () => {
    mocks.contact = () => contactFixture()
    render(() => <ContextRightPane />)
    await fireEvent.click(
      await screen.findByRole("button", { name: "Configure" })
    )
    await waitFor(() => expect(rightSidebarOpen()).toBe(false))
    setRightSidebarOpen(true)
    flush()
    await fireEvent.click(screen.getByText("Assistant files"))
    await fireEvent.click(
      screen.getByRole("button", { name: "Open contact file" })
    )
    expect(rightPaneTab()).toBe("files")
    expect(rightSidebarOpen()).toBe(true)
    expect(screen.getByLabelText("Unsaved file draft")).toBeInTheDocument()
  })

  it("contains narrow focus across native summaries, closes with Escape and restores its trigger", async () => {
    mocks.contact = () => contactFixture()
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()
    const rects = vi
      .spyOn(HTMLElement.prototype, "getClientRects")
      .mockReturnValue([{}] as unknown as DOMRectList)
    const view = render(() => <ContextRightPane narrow />)
    try {
      const close = screen.getByRole("button", { name: "Close chat details" })
      const last = await screen.findByText("Memories used 1", {
        selector: "summary",
      })
      await waitFor(() => expect(close).toHaveFocus())
      await fireEvent.keyDown(close, { key: "Tab", shiftKey: true })
      expect(last).toHaveFocus()
      await fireEvent.keyDown(last, { key: "Tab" })
      expect(close).toHaveFocus()
      await fireEvent.keyDown(close, { key: "Escape" })
      expect(rightSidebarOpen()).toBe(false)
      view.unmount()
      expect(trigger).toHaveFocus()
    } finally {
      rects.mockRestore()
      trigger.remove()
    }
  })

  it("lets the header wrapper own the landmark and geometry", async () => {
    render(() => (
      <section
        id="v2-context-right-pane"
        role="region"
        aria-label="Chat details"
      >
        <ContextRightPane headerDrawer narrow />
      </section>
    ))
    const region = screen.getByRole("region", { name: "Chat details" })
    const content = screen.getByTestId("v2-context-right-pane")
    expect(region).toContainElement(content)
    expect(document.querySelectorAll("#v2-context-right-pane")).toHaveLength(1)
    expect(content.tagName).toBe("DIV")
    expect(content).toHaveClass("is-header-drawer")
    expect(content).not.toHaveClass(
      "is-narrow",
      "row-end-3",
      "col-start-2",
      "z-20",
      "border-l"
    )
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument()
    expect(
      await screen.findByRole("region", { name: "Conversation context" })
    ).toBeVisible()
  })

  it("delegates header drawer focus, Tab and Escape handling to the parent", async () => {
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()
    const keyDown = vi.fn()
    const view = render(() => (
      <section role="region" aria-label="Chat details" onKeyDown={keyDown}>
        <ContextRightPane headerDrawer narrow />
      </section>
    ))
    try {
      await screen.findByRole("region", { name: "Conversation context" })
      expect(trigger).toHaveFocus()
      const close = screen.getByRole("button", { name: "Close chat details" })
      close.focus()
      const tab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      fireEvent(close, tab)
      expect(tab.defaultPrevented).toBe(false)
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      })
      fireEvent(close, escape)
      expect(escape.defaultPrevented).toBe(false)
      expect(keyDown).toHaveBeenCalledTimes(2)
      expect(rightSidebarOpen()).toBe(true)
      await fireEvent.click(close)
      expect(rightSidebarOpen()).toBe(false)
      view.unmount()
      expect(trigger).not.toHaveFocus()
    } finally {
      trigger.remove()
    }
  })

  it("honors the dirty editor guard when closing the header drawer", async () => {
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    mocks.setPreviewTarget({
      artifactId: "draft.md",
      agentId: "main",
      artifact: null,
    })
    render(() => <ContextRightPane headerDrawer />)
    const editor = screen.getByLabelText("Unsaved file draft")
    await fireEvent.input(editor, { target: { value: "Keep header draft" } })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: async () => false,
    })
    try {
      fireEvent.click(
        screen.getByRole("button", { name: "Close chat details" })
      )
      await Promise.resolve()
      expect(mocks.showList).not.toHaveBeenCalled()
      expect(rightSidebarOpen()).toBe(true)
      expect(editor).toHaveValue("Keep header draft")
    } finally {
      unregister()
    }
  })

  it("hides the Chat details header and closes directly to chat for direct chat previews", async () => {
    setRightSidebarOpen(true)
    setRightSidebarDirectPreview(true)
    setRightPaneTab("files")
    mocks.setPreviewTarget({
      artifactId: "chat-doc.md",
      agentId: "main",
      artifact: null,
    })
    try {
      render(() => <ContextRightPane headerDrawer />)
      expect(
        screen.queryByRole("heading", { name: "Chat details" })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("region", { name: "File preview" })
      ).toHaveAttribute("data-dismiss-style", "close")
      await fireEvent.click(
        screen.getByRole("button", { name: "Mock enter fullscreen" })
      )
      expect(rightSidebarFullscreen()).toBe(true)
      await fireEvent.click(
        screen.getByRole("button", { name: "Close file preview" })
      )
      expect(mocks.showList).toHaveBeenCalledOnce()
      expect(rightSidebarDirectPreview()).toBe(false)
      expect(rightSidebarFullscreen()).toBe(false)
    } finally {
      setRightSidebarDirectPreview(false)
      setRightSidebarFullscreen(false)
    }
  })

  it("retries restoring overview focus across animation frames until hidden/inert clears", async () => {
    mocks.contact = () => contactFixture()
    render(() => <ContextRightPane headerDrawer />)
    const opener = await screen.findByRole("button", {
      name: "Open conversation file",
    })
    const overview = screen.getByRole("region", {
      name: "Chat details overview",
    })
    opener.focus()
    await fireEvent.click(opener)
    expect(overview).toHaveAttribute("hidden")
    expect(overview).toHaveAttribute("inert")
    // Real browsers drop focus when a container becomes hidden/inert; jsdom does not.
    opener.blur()

    // Simulate a browser refusing focus while inert is still set on the initial
    // microtask, then succeeding once inert/hidden clear before the next frame.
    const rafCallbacks: FrameRequestCallback[] = []
    const origRaf = window.requestAnimationFrame
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    const focusSpy = vi.spyOn(opener, "focus")
    const originalFocus = focusSpy.getMockImplementation()
    let blockedOnce = true
    focusSpy.mockImplementation((options?: FocusOptions) => {
      if (blockedOnce) {
        blockedOnce = false
        return
      }
      if (originalFocus) originalFocus(options)
      else HTMLElement.prototype.focus.call(opener, options)
    })
    try {
      await fireEvent.click(
        screen.getByRole("button", { name: "Close file preview" })
      )
      await Promise.resolve()
      expect(opener).not.toHaveFocus()
      expect(rafCallbacks.length).toBeGreaterThan(0)
      const cb = rafCallbacks.shift()
      cb?.(16)
      expect(opener).toHaveFocus()
    } finally {
      focusSpy.mockRestore()
      window.requestAnimationFrame = origRaf
    }
  })
})
