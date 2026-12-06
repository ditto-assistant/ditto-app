import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"

const mocks = vi.hoisted(() => ({
  updateThread: vi.fn(async () => {}),
  setActiveThreadId: vi.fn(),
  activeThreadId: () => "thread-1",
  setEditingSession: vi.fn(),
  pinWriteSequence: undefined as ((sessionId: string) => number) | undefined,
  openNewThreadModal: vi.fn(),
  synthesize: vi.fn(),
  openWorkflowTarget: vi.fn(),
  toastLoading: vi.fn(() => "drafting"),
  toastDismiss: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useThreads", () => ({
  isSupersededPinError: () => false,
  useThreads: () => ({
    activeThreadId: mocks.activeThreadId,
    setActiveThreadId: mocks.setActiveThreadId,
    updateThread: mocks.updateThread,
    setEditingSession: mocks.setEditingSession,
    get pinWriteSequence() {
      return mocks.pinWriteSequence
    },
  }),
}))
// Rename hands the session to NewThreadModal through the modal registry.
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({ createOpenHandler: () => mocks.openNewThreadModal }),
}))
vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: mocks.toastLoading,
    dismiss: mocks.toastDismiss,
  },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "menu-user" }) }),
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  synthesizeRecipeFromThread: mocks.synthesize,
}))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: mocks.openWorkflowTarget,
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))

import { DRAFT_TIMEOUT_MS } from "@/components/workflows/workflowDraft"
import { DittoBackendError } from "@/types/errors"
import { STILL_BUILDING_RETRY_MS } from "@/components/chat-message/useSaveAsWorkflow"
import ThreadRowMenu from "./ThreadRowMenu"

const investorDraft = {
  name: "Monthly investor update",
  description: "",
  steps: [
    {
      name: "Draft the update",
      key: "draft",
      kind: "agentic",
      goal: "Write it",
      script: "",
      outputKey: "draft",
      control: null,
      allowedTools: [],
      autoApproveTools: [],
      onError: "stop",
      condition: null,
    },
  ],
  edges: [],
  inputSchema: [],
  issues: [],
  model: "",
  attempts: 1,
  ok: true,
  source: { sessionId: "thread-1", pairIds: ["p1"] },
  toolsNotInTrace: [],
  suggestedSchedule: undefined,
}

const session = {
  id: "thread-1",
  type: "chat" as const,
  title: "Quarterly plan",
  status: "active",
  pinned: true,
  createdAt: "",
  updatedAt: "",
}

beforeEach(() => {
  setTestFlags(WORKFLOW_FLAGS_ON)
  mocks.pinWriteSequence = undefined
})
afterEach(() => vi.clearAllMocks())

describe("ThreadRowMenu", () => {
  // Kobalte menus open on pointerdown, not click.
  const openMenu = async () => {
    fireEvent.pointerDown(
      screen.getByRole("button", { name: /^Chat actions for / }),
      {
        button: 0,
        pointerType: "mouse",
      }
    )
    flush()
    return screen.findByRole("menuitem", { name: "Archive" })
  }

  // Retiring the legacy shell (#2178) deleted TopBar and MenuPanelContent and
  // left ThreadSidebarContent unrendered, which quietly took rename and pin
  // with it: `updateThread(..., { title })` lost every caller, and nothing
  // could set `pinned` even though the sidebar still sorts by it. This menu is
  // now the only per-chat menu in the app, so assert the actions exist here.
  it("offers rename and pin alongside archive", async () => {
    render(() => <ThreadRowMenu session={session} />)
    await openMenu()

    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: "Unpin" })).toBeInTheDocument()
  })

  it("hands the session to the editor when renaming", async () => {
    render(() => <ThreadRowMenu session={session} />)
    await openMenu()
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }))
    flush()

    expect(mocks.setEditingSession).toHaveBeenCalledWith(session)
    expect(mocks.openNewThreadModal).toHaveBeenCalled()
  })

  it.each([
    { pinned: false, key: "Enter" },
    { pinned: false, key: " " },
    { pinned: true, key: "Enter" },
    { pinned: true, key: " " },
  ])("selects pin=$pinned with the $key key", async ({ pinned, key }) => {
    render(() => <ThreadRowMenu session={{ ...session, pinned }} />)
    await openMenu()
    const item = screen.getByRole("menuitem", {
      name: pinned ? "Unpin" : "Pin",
    })
    item.focus()
    fireEvent.keyDown(item, { key })
    flush()

    expect(mocks.updateThread).toHaveBeenCalledExactlyOnceWith("thread-1", {
      pinned: !pinned,
    })
  })

  it("selects Pin once for a mouse release followed by its click", async () => {
    render(() => <ThreadRowMenu session={{ ...session, pinned: false }} />)
    await openMenu()
    const item = screen.getByRole("menuitem", { name: "Pin" })
    fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
    fireEvent.click(item)
    flush()

    expect(mocks.updateThread).toHaveBeenCalledExactlyOnceWith("thread-1", {
      pinned: true,
    })
  })

  it("toggles pinning against the session's current state", async () => {
    render(() => <ThreadRowMenu session={session} />)
    await openMenu()
    fireEvent.pointerUp(screen.getByRole("menuitem", { name: "Unpin" }), {
      button: 0,
      pointerType: "mouse",
    })
    flush()

    expect(mocks.updateThread).toHaveBeenCalledWith("thread-1", {
      pinned: false,
    })
  })

  // Any chat can become a workflow: the whole chat is drafted (tools or not,
  // imported or not) and the review editor opens on it, unsaved.
  it("makes a workflow from the whole chat and opens the review editor", async () => {
    let finish!: (value: unknown) => void
    mocks.synthesize.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const imported = {
      ...session,
      id: "imported-1",
      title: "August investor update draft",
      metadata: { source: "import:chatgpt:conversation" },
    }
    render(() => <ThreadRowMenu session={imported} />)
    await openMenu()
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Make a workflow from this chat" })
    )
    flush()

    expect(mocks.synthesize.mock.calls[0].slice(0, 2)).toEqual([
      "menu-user",
      { sessionId: "imported-1", wholeChat: true, entry: "chat_menu" },
    ])
    // Drafting takes a while; once it does, say so until it is done, with a
    // way out on the status itself.
    await waitFor(
      () =>
        expect(mocks.toastLoading).toHaveBeenCalledWith(
          "Drafting a workflow from this chat…",
          expect.objectContaining({
            cancel: expect.objectContaining({ label: "Cancel" }),
          })
        ),
      { timeout: 2000 }
    )
    finish({
      ok: {
        name: "Monthly investor update",
        description: "",
        steps: [
          {
            name: "Draft the update",
            key: "draft",
            kind: "agentic",
            goal: "Write it",
            script: "",
            outputKey: "draft",
            control: null,
            allowedTools: [],
            autoApproveTools: [],
            onError: "stop",
            condition: null,
          },
        ],
        edges: [],
        inputSchema: [],
        issues: [],
        model: "",
        attempts: 1,
        ok: true,
        source: { sessionId: "imported-1", pairIds: ["p1", "p2"] },
        toolsNotInTrace: [],
        suggestedSchedule: undefined,
      },
    })
    await waitFor(() => expect(mocks.openWorkflowTarget).toHaveBeenCalled())
    const target = mocks.openWorkflowTarget.mock.calls[0][0]
    expect(target.draft.draft.name).toBe("Monthly investor update")
    expect(target.draft.source).toEqual({
      sessionId: "imported-1",
      pairIds: ["p1", "p2"],
    })
    expect(target.draft.origin).toEqual({ entry: "chat_menu" })
    expect(mocks.toastDismiss).toHaveBeenCalledWith("drafting")
  })

  // FB-60: a long draft is answered "still being built" before Cloudflare
  // gives up on the request; the app asks again with the same request, which
  // picks that build up, instead of showing a drafting error.
  it("asks again while the draft is still being built, then opens it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const stillBuilding = () => ({
        err: new DittoBackendError(
          {
            status: 503,
            message:
              "This workflow is still being built. Try again in a minute to pick it up.",
            code: "workflow_still_building",
            action: "retry",
            ref: "ref-fb60",
          },
          { referenceId: "ref-fb60" }
        ),
      })
      mocks.synthesize
        .mockResolvedValueOnce(stillBuilding())
        .mockResolvedValueOnce(stillBuilding())
        .mockResolvedValueOnce({ ok: investorDraft })
      render(() => <ThreadRowMenu session={session} />)
      await openMenu()
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Make a workflow from this chat" })
      )
      flush()
      await waitFor(() => expect(mocks.synthesize).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(STILL_BUILDING_RETRY_MS)
      await waitFor(() => expect(mocks.synthesize).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(STILL_BUILDING_RETRY_MS)
      await waitFor(() => expect(mocks.openWorkflowTarget).toHaveBeenCalled())
      expect(mocks.synthesize).toHaveBeenCalledTimes(3)
      // The same request each time, so the backend joins its build.
      for (const call of mocks.synthesize.mock.calls)
        expect(call.slice(0, 2)).toEqual([
          "menu-user",
          { sessionId: "thread-1", wholeChat: true, entry: "chat_menu" },
        ])
      expect(mocks.notifyError).not.toHaveBeenCalled()
      expect(mocks.openWorkflowTarget.mock.calls[0][0].draft.draft.name).toBe(
        "Monthly investor update"
      )
    } finally {
      vi.useRealTimers()
      // clearAllMocks keeps unused once-values; a failure here must not
      // hand them to the next test.
      mocks.synthesize.mockReset()
    }
  })

  // A draft that is still building when the wait runs out says so with the
  // build's ref, not a bare "took too long".
  it("shows the build's ref if it is still building at the time limit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const err = new DittoBackendError(
        {
          status: 503,
          message:
            "This workflow is still being built. Try again in a minute to pick it up.",
          code: "workflow_still_building",
          ref: "ref-fb60",
        },
        { referenceId: "ref-fb60" }
      )
      mocks.synthesize.mockResolvedValue({ err })
      render(() => <ThreadRowMenu session={session} />)
      await openMenu()
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Make a workflow from this chat" })
      )
      flush()
      await vi.advanceTimersByTimeAsync(DRAFT_TIMEOUT_MS + 1)
      await waitFor(() => expect(mocks.notifyError).toHaveBeenCalled())
      expect(mocks.notifyError.mock.calls[0][0]).toBe(err)
      expect(mocks.openWorkflowTarget).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      // clearAllMocks keeps unused once-values; a failure here must not
      // hand them to the next test.
      mocks.synthesize.mockReset()
    }
  })

  it("stops drafting from the status's Cancel, and opens nothing", async () => {
    let finish!: (value: unknown) => void
    mocks.synthesize.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(() => <ThreadRowMenu session={session} />)
    await openMenu()
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Make a workflow from this chat" })
    )
    flush()
    await waitFor(() => expect(mocks.toastLoading).toHaveBeenCalled(), {
      timeout: 2000,
    })
    const [, options] = mocks.toastLoading.mock.calls[0] as unknown as [
      string,
      { cancel: { onClick: () => void } },
    ]
    options.cancel.onClick()
    await waitFor(() =>
      expect(mocks.toastDismiss).toHaveBeenCalledWith("drafting")
    )
    expect(mocks.synthesize.mock.calls[0][2].aborted).toBe(true)
    finish({ err: new Error("aborted") })
    await Promise.resolve()
    expect(mocks.openWorkflowTarget).not.toHaveBeenCalled()
  })

  it("has no Make a workflow item with workflow_from_chat off", async () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_from_chat: false })
    flush()
    render(() => <ThreadRowMenu session={session} />)
    await openMenu()
    expect(
      screen.queryByRole("menuitem", { name: "Make a workflow from this chat" })
    ).toBeNull()
    // The rest of the menu is as it was.
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeInTheDocument()
  })

  it("offers Pin for a chat that is not pinned", async () => {
    render(() => <ThreadRowMenu session={{ ...session, pinned: false }} />)
    await openMenu()

    expect(screen.getByRole("menuitem", { name: "Pin" })).toBeInTheDocument()
  })

  // Archiving removes a chat from the sidebar and the trigger sits under the
  // pointer while scrolling, so it must not fire straight from the menu.
  it("does not archive until the dialog is confirmed", async () => {
    render(() => <ThreadRowMenu session={session} />)
    fireEvent.click(await openMenu())
    flush()

    await screen.findByText("Archive this chat?")
    expect(mocks.updateThread).not.toHaveBeenCalled()
  })

  it("names the chat it is about to archive", async () => {
    render(() => <ThreadRowMenu session={session} />)
    fireEvent.click(await openMenu())
    flush()

    expect(await screen.findByText(/Quarterly plan/)).toBeInTheDocument()
  })

  it("archives and clears pinning once confirmed", async () => {
    render(() => <ThreadRowMenu session={session} />)
    fireEvent.click(await openMenu())
    flush()
    await screen.findByText("Archive this chat?")

    const buttons = screen.getAllByRole("button", { name: "Archive" })
    fireEvent.click(buttons[buttons.length - 1])
    flush()

    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith("thread-1", {
        status: "archived",
        pinned: false,
      })
    )
    // Staying on an archived chat would strand the user on a conversation
    // that is no longer in the list.
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith(null)
  })

  it("cancels without touching the thread", async () => {
    render(() => <ThreadRowMenu session={session} />)
    fireEvent.click(await openMenu())
    flush()
    await screen.findByText("Archive this chat?")

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()

    await waitFor(() =>
      expect(screen.queryByText("Archive this chat?")).toBeNull()
    )
    expect(mocks.updateThread).not.toHaveBeenCalled()
  })

  it("offers Unarchive for an already-archived chat and preserves its pin state", async () => {
    render(() => (
      <ThreadRowMenu
        session={{ ...session, status: "archived", pinned: true }}
      />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: /^Chat actions for / }),
      {
        button: 0,
        pointerType: "mouse",
      }
    )
    flush()
    const item = await screen.findByRole("menuitem", { name: "Unarchive" })
    fireEvent.click(item)
    flush()

    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith("thread-1", {
        status: "active",
        pinned: true,
      })
    )
  })

  it("keeps an unpinned archived chat unpinned when unarchived", async () => {
    render(() => (
      <ThreadRowMenu
        session={{ ...session, status: "archived", pinned: false }}
      />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: /^Chat actions for / }),
      {
        button: 0,
        pointerType: "mouse",
      }
    )
    flush()
    const item = await screen.findByRole("menuitem", { name: "Unarchive" })
    fireEvent.click(item)
    flush()

    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith("thread-1", {
        status: "active",
        pinned: false,
      })
    )
  })

  it("shows an in-place error saying the pin did not stick when pinning fails", async () => {
    mocks.updateThread.mockRejectedValueOnce(new Error("PATCH 500"))
    render(() => <ThreadRowMenu session={{ ...session, pinned: false }} />)
    await openMenu()
    fireEvent.pointerUp(screen.getByRole("menuitem", { name: "Pin" }), {
      button: 0,
      pointerType: "mouse",
    })
    flush()

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Pin did not stick. Try again.")
  })

  it("shows an in-place error when unpinning fails and clears it on retry", async () => {
    mocks.updateThread
      .mockRejectedValueOnce(new Error("PATCH 500"))
      .mockResolvedValueOnce(undefined)
    render(() => <ThreadRowMenu session={{ ...session, pinned: true }} />)
    await openMenu()
    fireEvent.pointerUp(screen.getByRole("menuitem", { name: "Unpin" }), {
      button: 0,
      pointerType: "mouse",
    })
    flush()

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Unpin did not stick. Try again.")

    await openMenu()
    fireEvent.pointerUp(screen.getByRole("menuitem", { name: "Unpin" }), {
      button: 0,
      pointerType: "mouse",
    })
    flush()

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })

  it("suppresses error toasts from a superseded pin request and reports the newer write", async () => {
    const { toast } = await import("@/lib/toast")
    let seq = 0
    mocks.pinWriteSequence = () => seq
    const pending: Array<{
      resolve: () => void
      reject: (error: Error) => void
    }> = []
    mocks.updateThread.mockImplementation(() => {
      seq += 1
      return new Promise<void>((resolve, reject) => {
        pending.push({ resolve, reject })
      })
    })
    render(() => <ThreadRowMenu session={{ ...session, pinned: false }} />)

    await openMenu()
    fireEvent.pointerUp(screen.getByRole("menuitem", { name: "Pin" }), {
      button: 0,
      pointerType: "mouse",
    })
    flush()
    await openMenu()
    fireEvent.pointerUp(screen.getByRole("menuitem", { name: "Pin" }), {
      button: 0,
      pointerType: "mouse",
    })
    flush()
    expect(pending).toHaveLength(2)

    // First write fails after the second has already started: no stale error.
    pending[0]!.reject(new Error("stale PATCH 500"))
    await Promise.resolve()
    await Promise.resolve()
    expect(toast.error).not.toHaveBeenCalled()
    expect(screen.queryByRole("alert")).toBeNull()

    // Second (latest) write succeeds: reported normally.
    pending[1]!.resolve()
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Chat pinned")
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("reports a pin failure when updateThread rejects before advancing pinWriteSequence", async () => {
    const { toast } = await import("@/lib/toast")
    mocks.pinWriteSequence = () => 0
    mocks.updateThread.mockRejectedValueOnce(
      new Error("Workspace scope is not resolved")
    )
    render(() => <ThreadRowMenu session={{ ...session, pinned: false }} />)

    await openMenu()
    fireEvent.pointerUp(screen.getByRole("menuitem", { name: "Pin" }), {
      button: 0,
      pointerType: "mouse",
    })
    flush()

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Pin did not stick. Try again.")
    expect(toast.error).toHaveBeenCalledWith("Pin did not stick. Try again.", {
      id: "thread-pin-error-thread-1",
    })
  })
})
