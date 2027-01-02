import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  getNotification,
  isNotificationPending,
  isNotificationUnread,
  needsYouList,
  notificationsPopoverOpen,
  resetNotificationsForTest,
  setNotificationScope,
  toggleNotificationsPopover,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { toolApprovalRefusal } from "@/components/chat-message/toolApprovalNotices"
import {
  type ChatCardState,
  clearHydratedChatCardStates,
  hydrateChatCardStates,
  hydratedCardState,
  toolApprovalCardKey,
} from "@/lib/chatCardState"
import { NotificationList } from "./NotificationsPanel"

// A gated tool call is answered IN the notification row.
//
// The person who can allow a destructive call made through an inference
// endpoint is usually not at the machine that made it — the caller is a coding
// agent on a laptop, the approver is wherever they are. A queue you have to
// navigate to is a queue that does not get cleared, so the two buttons live on
// the row.

const mocks = vi.hoisted(() => ({
  requestAgentTask: vi.fn(),
  requestAgentTasks: vi.fn(),
  requestThread: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestAgentTask,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: mocks.requestAgentTasks,
  requestFileSuggestionReview: vi.fn(),
  requestThread: mocks.requestThread,
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => ({ isMain: true, kgID: "" }),
    isPending: () => false,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
  }),
}))

vi.mock("@/hooks/toolApprovalDecisions", () => ({
  allowToolApproval: mocks.approve,
  declineToolApproval: mocks.reject,
}))

vi.mock("@/components/chat-message/ToolApprovalCard", () => ({
  ToolApprovalCard: (props: { proposal: { spec: { approvalId: string } } }) => (
    <div data-testid="full-request">{props.proposal.spec.approvalId}</div>
  ),
}))

const seedApproval = (overrides: Record<string, unknown> = {}): void => {
  upsertNotification({
    id: "srv:notification-1",
    serverId: "notification-1",
    serverKind: "tool_approval_requested",
    kind: "tool_approval",
    title: "Approval needed: Delete page",
    body: "notion__delete_page was called through one of your endpoints.",
    severity: "warning",
    approvalId: "approval-1",
    approvalTool: "notion__delete_page",
    timestamp: Date.now(),
    ...overrides,
  })
}

describe("V2 notification tool approvals", () => {
  afterEach(() => {
    clearHydratedChatCardStates()
    setNotificationScope("")
    resetNotificationsForTest()
    flush()
    vi.clearAllMocks()
  })

  it("keeps focus on the expanded request when Review details disappears", async () => {
    seedApproval({
      approval: {
        toolName: "create_note",
        toolTitle: "Create note",
        arguments: { title: "Draft" },
      },
    })
    render(() => <NotificationList />)
    flush()
    const more = screen.getByRole("button", { name: "Review details" })
    more.focus()
    await fireEvent.click(more)
    flush()
    const head = screen.getByRole("button", {
      expanded: true,
      name: /Create note/i,
    })
    expect(head).toHaveFocus()
    expect(mocks.approve).not.toHaveBeenCalled()
    expect(mocks.reject).not.toHaveBeenCalled()
  })

  it("says that a cut message has more, and shows all of it", async () => {
    const height = vi
      .spyOn(Element.prototype, "scrollHeight", "get")
      .mockReturnValue(400)
    const body = `Hi Sam,\n\n${"Thank you. ".repeat(40)}Goodbye.`
    seedApproval({
      approval: {
        toolName: "gmail__reply",
        arguments: { is_html: false, body, to: "sam@example.com" },
      },
    })
    render(() => <NotificationList />)
    flush()
    expect(screen.queryByText("Is HTML")).toBeNull()
    fireEvent.click(
      await screen.findByRole("button", { name: "Show full message" })
    )
    flush()
    expect(screen.getByText("Is HTML")).toBeTruthy()
    expect(screen.getByText(/Goodbye\.$/)).toBeTruthy()
    expect(mocks.approve).not.toHaveBeenCalled()
    height.mockRestore()
  })

  it("ignores held Enter only outside composition on a request header", async () => {
    seedApproval()
    render(() => <NotificationList />)
    flush()
    const head = screen.getByRole("button", {
      expanded: false,
      name: /Delete page/,
    })
    const held = { key: "Enter", repeat: true }
    expect(await fireEvent.keyDown(head, held)).toBe(false)
    expect(await fireEvent.keyDown(head, { ...held, isComposing: true })).toBe(
      true
    )
    expect(await fireEvent.keyDown(head, { key: "Enter" })).toBe(true)
    expect(await fireEvent.keyDown(head, { key: " ", repeat: true })).toBe(true)
  })

  it("offers allow and decline on the row itself", () => {
    seedApproval()
    flush()
    render(() => <NotificationList />)

    expect(
      screen.getByRole("button", { name: /allow notion__delete_page/i })
    ).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /don't run notion__delete_page/i })
    ).toBeTruthy()
  })

  it.each([true, false])(
    "acknowledges the title in place without visiting /approvals (pending %s)",
    (pending) => {
      seedApproval({
        approvalId: pending ? "approval-1" : undefined,
        actionable: pending,
        href: "/approvals?id=approval-1",
      })
      toggleNotificationsPopover(true)
      flush()
      render(() => <NotificationList compact />)
      if (!pending) {
        fireEvent.click(screen.getByText("1 approval already handled"))
        flush()
      }
      fireEvent.click(screen.getByText(/Delete page/))
      flush()
      expect(isNotificationUnread("srv:notification-1")).toBe(false)
      expect(notificationsPopoverOpen()).toBe(true)
      expect(needsYouList()).toHaveLength(pending ? 1 : 0)
      expect(mocks.approve).not.toHaveBeenCalled()
      expect(mocks.reject).not.toHaveBeenCalled()
    }
  )

  it("allows the call through the approval id, not the notification id", async () => {
    mocks.approve.mockResolvedValue({ id: "approval-1", status: "applied" })
    seedApproval()
    flush()
    render(() => <NotificationList />)

    fireEvent.click(
      screen.getByRole("button", { name: /allow notion__delete_page/i })
    )
    flush()
    await waitFor(() =>
      expect(mocks.approve).toHaveBeenCalledWith(
        "approval-1",
        { shownMark: undefined },
        expect.any(Function)
      )
    )
    expect(mocks.reject).not.toHaveBeenCalled()
  })

  const allow = { name: /allow notion__delete_page/i }
  const decline = { name: /don't run notion__delete_page/i }
  const check = { name: "Check in chat" }
  const waiting = "This request is waiting in its chat."
  const refuseWith = (code: string) =>
    mocks.approve.mockResolvedValue(toolApprovalRefusal((text) => text, code))
  const knowCard = (
    more: Partial<ChatCardState>,
    thread?: { graphId: string; sessionId: string }
  ) =>
    hydrateChatCardStates(
      new QueryClient(),
      "person",
      {
        card: {
          cardKey: toolApprovalCardKey("approval-1"),
          kind: "tool_approval_proposal",
          cardId: "approval-1",
          status: "pending",
          ...more,
        },
      },
      thread
    )

  it.each([
    ["tool_approval_tool_changed", "This tool has changed", [0, 1]],
    ["tool_approval_tool_address_changed", "at another address", [0, 1]],
    ["tool_approval_tool_options_changed", "What this tool accepts", [0, 1]],
    ["tool_approval_check_again", "Ditto now checks a tool", [0, 1]],
    ["tool_approval_tool_unchecked", "Couldn't check this tool", [1, 1]],
    ["tool_approval_tool_reconnect", "needs to be reconnected", [1, 1]],
    ["tool_approval_tool_keeps_changing", "keeps changing", [0, 0]],
  ])(
    "says that the call was not run, as its card does (%s)",
    async (code, text, [allows, declines]) => {
      refuseWith(code)
      seedApproval({ approvalInChat: true })
      flush()
      render(() => <NotificationList />)
      fireEvent.click(screen.getByRole("button", allow))
      flush()
      await waitFor(() =>
        expect(screen.getByText(new RegExp(text))).toBeTruthy()
      )
      expect(screen.getByText(/Nothing was run/)).toBeTruthy()
      expect(screen.queryByText(/Couldn’t confirm/)).toBeNull()
      expect(screen.queryAllByRole("button", allow)).toHaveLength(allows)
      expect(screen.queryAllByRole("button", decline)).toHaveLength(declines)
      expect(screen.queryAllByRole("button", check)).toHaveLength(0)
      // Without a chat to open, it says where the card is.
      expect(screen.queryAllByText(waiting)).toHaveLength(
        allows || !declines ? 0 : 1
      )
    }
  )

  it("leads to the card in its chat instead of allowing a changed tool", () => {
    setNotificationScope("person")
    // The history says where the card is, a live update may not.
    knowCard({ pairId: "pair-1" }, { graphId: "", sessionId: "chat-1" })
    knowCard({ sessionId: "chat-1" })
    seedApproval({ approvedOnCardOnly: true, approvalInChat: true })
    flush()
    render(() => <NotificationList />)
    expect(screen.queryByRole("button", allow)).toBeNull()
    expect(screen.queryByText(waiting)).toBeNull()
    expect(screen.getByRole("button", decline)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", check))
    flush()
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "chat-1",
      question: {
        uid: "person",
        approvalId: "approval-1",
        pairId: "pair-1",
      },
    })
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it("opens the chat its notification names while the card is not known", () => {
    seedApproval({
      approvedOnCardOnly: true,
      approvalChat: { graphId: "", sessionId: "chat-2" },
    })
    flush()
    render(() => <NotificationList />)
    expect(screen.queryByRole("button", allow)).toBeNull()
    expect(screen.getByText(waiting)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
    flush()
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "chat-2",
    })
  })

  it("doesn't speak of a chat when there is none", () => {
    seedApproval({ approvedOnCardOnly: true, approvalInChat: false })
    flush()
    render(() => <NotificationList />)
    expect(
      screen.getByText("This request can't be approved from here.")
    ).toBeTruthy()
    expect(screen.queryByText(waiting)).toBeNull()
    expect(screen.getByRole("button", decline)).toBeTruthy()
  })

  it("does not guess the space of a card", () => {
    setNotificationScope("person")
    knowCard({ pairId: "pair-1", sessionId: "chat-1" })
    seedApproval({ approvedOnCardOnly: true, approvalInChat: true })
    flush()
    render(() => <NotificationList />)
    expect(screen.queryByRole("button", check)).toBeNull()
    expect(screen.getByText(waiting)).toBeTruthy()

    // The history adds what is missing and leaves what is known.
    knowCard({ graphId: "space" })
    knowCard({ pairId: "pair-1" }, { graphId: "other", sessionId: "chat-9" })
    flush()
    expect(
      hydratedCardState("person", toolApprovalCardKey("approval-1"))
    ).toMatchObject({ graphId: "space", sessionId: "chat-1", pairId: "pair-1" })
    expect(screen.getByRole("button", check)).toBeTruthy()
  })

  it("stays unread while its chat's space cannot be opened", () => {
    seedApproval({
      approvedOnCardOnly: true,
      approvalChat: { graphId: "left-space", sessionId: "chat-2" },
    })
    flush()
    render(() => <NotificationList />)
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
    flush()
    expect(mocks.requestThread).not.toHaveBeenCalled()
    expect(isNotificationUnread("srv:notification-1")).toBe(true)
  })

  it.each([
    ["Allow", {}, {}],
    ["Allow", { approvalRequiresPasskey: true }, { requiresPasskey: true }],
    [
      "Allow Notes 15m",
      { approvalCanGrantScoped: true, approvalTargetApp: "Notes" },
      { grantDurationMinutes: 15 },
    ],
  ])(
    "sends the mark of the row it was allowed on (%s %o)",
    async (label, entry, sent) => {
      mocks.approve.mockResolvedValue(true)
      seedApproval({ approvalMark: "mark-1", ...entry })
      flush()
      render(() => <NotificationList />)
      fireEvent.click(
        screen.getAllByText(label, { selector: ".is-current" })[0]
      )
      flush()
      await waitFor(() =>
        expect(mocks.approve).toHaveBeenCalledWith(
          "approval-1",
          { shownMark: "mark-1", ...sent },
          expect.any(Function)
        )
      )
    }
  )

  it.each([
    ["unproven", 2],
    [false, 0],
  ])(
    "keeps a purchase open only while its passkey is missing (%s)",
    async (answer, buttons) => {
      mocks.approve.mockResolvedValue(answer)
      seedApproval({ approvalRequiresPasskey: true })
      flush()
      render(() => <NotificationList />)
      fireEvent.click(
        screen.getAllByText("Allow", { selector: ".is-current" })[0]
      )
      flush()
      await waitFor(() =>
        expect(document.querySelector('[aria-busy="true"]')).toBeNull()
      )
      expect(getNotification("srv:notification-1")?.body).toMatch(
        buttons ? /^notion__delete_page was/ : /^Couldn’t confirm whether/
      )
      expect(
        screen.queryAllByRole("button", { name: /notion__delete_page$/ })
      ).toHaveLength(buttons)
    }
  )

  it("opens the chat of a card without a place in it", () => {
    setNotificationScope("person")
    knowCard({ graphId: "", sessionId: "chat-1" })
    seedApproval({ approvedOnCardOnly: true, approvalInChat: true })
    flush()
    render(() => <NotificationList />)
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }))
    flush()
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "chat-1",
    })
  })

  it("declines without running the tool", async () => {
    mocks.reject.mockResolvedValue({ id: "approval-1", status: "rejected" })
    seedApproval()
    flush()
    render(() => <NotificationList />)

    fireEvent.click(
      screen.getByRole("button", { name: /don't run notion__delete_page/i })
    )
    flush()
    await waitFor(() => expect(mocks.reject).toHaveBeenCalledWith("approval-1"))
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  // Two clicks must not become two deletes. The server also refuses the second
  // (it claims the row before executing), but a UI that fires twice and relies
  // on a 409 to save it is a UI that shows the user an error for doing nothing
  // wrong.
  it("does not fire twice while a decision is in flight", async () => {
    let settle: (value: unknown) => void = () => {}
    mocks.approve.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve
      })
    )
    seedApproval()
    flush()
    render(() => <NotificationList />)

    const allow = screen.getByRole("button", {
      name: /allow notion__delete_page/i,
    })
    fireEvent.click(allow)
    flush()
    fireEvent.click(allow)
    flush()
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(1))
    expect(allow.hasAttribute("disabled")).toBe(true)

    settle({ id: "approval-1", status: "applied" })
    await waitFor(() => {
      expect(getNotification("srv:notification-1")).toMatchObject({
        done: true,
        approvalId: undefined,
      })
      expect(isNotificationPending("srv:notification-1")).toBe(false)
    })
    expect(allow.isConnected).toBe(false)
    expect(
      screen.queryByRole("button", { name: /allow notion__delete_page/i })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: /don't run notion__delete_page/i })
    ).toBeNull()
    expect(mocks.approve).toHaveBeenCalledTimes(1)
  })

  // Answering a question is reading it. Leaving the row unread would leave a
  // badge for something the user already settled.
  it("marks the row read when a decision is made", async () => {
    mocks.approve.mockResolvedValue({ id: "approval-1", status: "applied" })
    seedApproval()
    flush()
    render(() => <NotificationList />)
    expect(isNotificationUnread("srv:notification-1")).toBe(true)

    fireEvent.click(
      screen.getByRole("button", { name: /allow notion__delete_page/i })
    )
    flush()
    await waitFor(() =>
      expect(isNotificationUnread("srv:notification-1")).toBe(false)
    )
  })

  // Only an approval row is answerable. Every other kind would render two
  // buttons that mean nothing.
  it("does not offer decisions on ordinary notifications", () => {
    upsertNotification({
      id: "srv:notification-2",
      serverId: "notification-2",
      kind: "system",
      title: "Report ready",
      body: "Your weekly report is available.",
      timestamp: Date.now(),
    })
    render(() => <NotificationList />)
    expect(screen.queryByRole("button", { name: /^allow/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /don't run/i })).toBeNull()
  })

  it("never offers a 15m grant button without a verified target app or origin", () => {
    seedApproval({
      id: "srv:comp-untargeted",
      serverId: "comp-untargeted",
      title: "Take screenshot on MacBook",
      body: "Ditto wants to inspect MacBook.",
      approvalId: "apr-untargeted",
      approvalTool: "capture_screen",
      approvalCanGrantScoped: true,
    })
    seedApproval({
      id: "srv:comp-targeted",
      serverId: "comp-targeted",
      title: "Click New Note in Notes on MacBook",
      body: "Ditto wants to act in Notes on MacBook.",
      timestamp: Date.now() - 1000,
      approvalId: "apr-targeted",
      approvalTool: "click",
      approvalCanGrantScoped: true,
      approvalTargetApp: "com.apple.Notes",
    })
    flush()
    render(() => <NotificationList />)
    // Targeted row gets its scoped 15m button; untargeted row does NOT get an unscoped "Allow 15m" button.
    expect(
      screen.getByRole("button", { name: /allow com\.apple\.notes 15m/i })
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^allow 15m$/i })).toBeNull()
  })

  it("doesn't say that nothing is to be done when the person has to check", () => {
    const closed = { approvalId: undefined, actionable: false, done: true }
    seedApproval({ ...closed, outcomeUnknown: true })
    flush()
    render(() => <NotificationList />)
    const handled = "1 approval already handled"
    expect(screen.queryByText("No action needed")).toBeNull()
    expect(screen.queryByText(handled)).toBeNull()
    seedApproval(closed)
    flush()
    expect(screen.getByText(handled)).toBeInTheDocument()
  })
})

describe("a request that has to be read first", () => {
  afterEach(() => {
    resetNotificationsForTest()
    vi.clearAllMocks()
  })

  it("opens the whole request instead of offering Allow", async () => {
    setNotificationScope("user-1")
    seedApproval({ approvedAfterReading: true })
    render(() => <NotificationList />)
    flush()
    expect(screen.queryByRole("button", { name: /^Allow/ })).toBeNull()
    expect(screen.queryByTestId("full-request")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^Review request/ }))
    expect((await screen.findByTestId("full-request")).textContent).toBe(
      "approval-1"
    )
    expect(mocks.approve).not.toHaveBeenCalled()
    // The card has its own Reject.
    expect(screen.queryByRole("button", { name: /don't run/i })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^Hide request/ }))
    await waitFor(() => expect(screen.queryByTestId("full-request")).toBeNull())
  })

  it("keeps the request out of a closed list and of another account", async () => {
    setNotificationScope("user-1")
    seedApproval({ approvedAfterReading: true })
    const [active, setActive] = createSignal(true)
    render(() => <NotificationList active={active()} />)
    flush()
    const open = () =>
      fireEvent.click(screen.getByRole("button", { name: /^Review request/ }))
    open()
    await screen.findByTestId("full-request")
    setActive(false)
    flush()
    expect(screen.queryByTestId("full-request")).toBeNull()
    setActive(true)
    flush()
    await screen.findByTestId("full-request")
    setNotificationScope("user-2")
    seedApproval({ approvedAfterReading: true })
    flush()
    expect(screen.queryByTestId("full-request")).toBeNull()
  })

  it("gives the focus back to the list when the decided request goes", async () => {
    setNotificationScope("user-1")
    seedApproval({ approvedAfterReading: true })
    render(() => <NotificationList />)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Review request/ }))
    const card = await screen.findByTestId("full-request")
    card.tabIndex = -1
    card.focus()
    expect(document.activeElement).toBe(card)
    seedApproval({ approvedAfterReading: true, approvalId: undefined })
    flush()
    expect(screen.queryByTestId("full-request")).toBeNull()
    await waitFor(() =>
      expect(document.activeElement?.className).toContain("notification-row")
    )
  })
})
