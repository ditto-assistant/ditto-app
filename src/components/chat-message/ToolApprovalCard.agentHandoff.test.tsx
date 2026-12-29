import { flush, Loading } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import {
  applyChatCardRealtimeEvent,
  clearHydratedChatCardStates,
  toolApprovalCardKey,
} from "@/lib/chatCardState"
import { DittoHTTPError } from "@/types/errors"
import { ToolApprovalCard } from "./ToolApprovalCard"
import {
  parseToolApprovalProposal,
  type ToolApprovalProposal,
} from "./toolApprovalCardProtocol"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  flags: {} as Record<string, boolean>,
  openThread: vi.fn(),
  // The passkey prompt stays open: the person has not finished approving.
  passkeyPrompt: vi.fn(() => new Promise(() => {})),
  // Undefined: the card is rendered outside the app's ThreadProvider.
  sidebarAgents: undefined as
    | { id: string; name: string; mainThreadId: string }[]
    | undefined,
}))

vi.mock("@/hooks/useThreads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useThreads")>()
  return {
    ...actual,
    useOptionalThreads: () =>
      api.sidebarAgents
        ? {
            sidebarAgents: () =>
              api.sidebarAgents!.map((agent) => ({
                kind: "chat",
                kgId: "",
                status: "active",
                pinned: false,
                threadCount: 1,
                lastActivityAt: null,
                metadata: {},
                connections: [],
                ...agent,
              })),
          }
        : undefined,
  }
})

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: api.openThread }),
}))

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return { ...actual, fetchDittoAPIOrThrow: api.get }
})

vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: api.approve,
    rejectToolApproval: api.reject,
  }
})

vi.mock("@/api/passkeys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/passkeys")>()
  return {
    ...actual,
    isBundledDesktopPasskeyUnsupported: () => false,
    requestPasskeyApprovalProof: api.passkeyPrompt,
  }
})

vi.mock("@/hooks/useFeatures", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useFeatures")>()
  return {
    ...actual,
    useCachedFeature: (key: string) => () => api.flags[key] ?? false,
  }
})

// In the app the reply renders under ModalProvider (FullApp); here it only has
// to reach the Markdown renderer intact. The simulator probe checks the drawn
// Markdown.
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children?: string }) => (
    <div data-testid="handoff-markdown">{props.children}</div>
  ),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

const future = () => new Date(Date.now() + 10 * 60_000).toISOString()

const args = {
  agent: "agent-research",
  agent_name: "Research agent",
  space: "personal",
  space_name: "Personal",
  thread_id: "research-main",
  message: "What did you find on Lisbon hotels?",
  source_agent_id: "main",
}

const proposal = parseToolApprovalProposal({
  kind: "tool_approval_proposal",
  approvalId: "approval-1",
  status: "awaiting_confirmation",
  spec: {
    approvalId: "approval-1",
    toolName: "message_agent",
    toolTitle: "Message agent Research agent",
    arguments: args,
    expiresAt: future(),
  },
}) as ToolApprovalProposal

const answered = {
  message_id: "msg-1",
  status: "completed",
  agent_id: "agent-research",
  agent_name: "Research agent",
  thread_id: "research-main",
  space_name: "Personal",
  pair_id: "pair-1",
  answer: "Three good fits, all with **free cancellation**.",
}

function row(
  status: ToolApproval["status"],
  extra: Partial<ToolApproval> = {}
): ToolApproval {
  return {
    id: "approval-1",
    status,
    toolName: "message_agent",
    toolTitle: "Message agent Research agent",
    arguments: args,
    expiresAt: future(),
    ...extra,
  }
}

let client: QueryClient

function renderCard() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p>suspense fallback</p>}>
        <ToolApprovalCard proposal={proposal} />
      </Loading>
    </QueryClientProvider>
  ))
}

const thread = () => document.querySelector("[data-agent-handoff]")
const toggle = () => screen.getByTestId("cross-agent-reply-toggle")

describe("ToolApprovalCard: message_agent handoff thread (FB-128)", () => {
  beforeEach(() => {
    api.flags = { agent_direct_messaging: true }
    api.sidebarAgents = undefined
    clearHydratedChatCardStates()
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    clearHydratedChatCardStates()
  })

  it("draws an approved handoff as a collapsed thread with the reply", async () => {
    api.get.mockResolvedValue(row("applied", { result: answered }))
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    expect(thread()?.getAttribute("data-reply-state")).toBe("answered")
    expect(toggle()).toHaveAttribute("aria-expanded", "false")
    expect(toggle().textContent).toContain("Research agent")
    expect(toggle().textContent).toContain("1 reply")
    // The one-line preview is the reply, without Markdown markers.
    expect(toggle().textContent).toContain(
      "Three good fits, all with free cancellation."
    )
    expect(
      screen.queryByText("Approved. Ditto is picking it up from here.")
    ).toBeNull()
    expect(document.querySelector("[data-tool-approval]")).toBeNull()

    fireEvent.click(toggle())
    flush()
    expect(toggle()).toHaveAttribute("aria-expanded", "true")
    const messages = screen.getByRole("list", {
      name: "Thread with Research agent",
    })
    expect(messages.querySelectorAll(":scope > li")).toHaveLength(2)
    expect(messages.textContent).toContain(
      "What did you find on Lisbon hotels?"
    )
    expect(screen.getByTestId("handoff-markdown").textContent).toBe(
      "Three good fits, all with **free cancellation**."
    )
  })

  it("offers the messaged agent's chat when this person can open it", async () => {
    api.get.mockResolvedValue(row("applied", { result: answered }))
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    fireEvent.click(toggle())
    flush()
    // Outside the app shell there is nowhere to go.
    expect(screen.queryByTestId("agent-handoff-open")).toBeNull()
    cleanup()

    api.sidebarAgents = [
      {
        id: "agent-research",
        name: "Research agent",
        mainThreadId: "research-main",
      },
    ]
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    fireEvent.click(toggle())
    flush()
    fireEvent.click(screen.getByTestId("agent-handoff-open"))
    expect(api.openThread).toHaveBeenCalledWith("research-main")
    cleanup()

    // A message sent to one of the agent's other threads opens that thread.
    api.openThread.mockClear()
    api.get.mockResolvedValue(
      row("applied", { result: { ...answered, thread_id: "research-side" } })
    )
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    fireEvent.click(toggle())
    flush()
    fireEvent.click(screen.getByTestId("agent-handoff-open"))
    expect(api.openThread).toHaveBeenCalledWith("research-side")
    cleanup()

    // A Main alias is not a thread id to open as is: the agent's own row is.
    api.openThread.mockClear()
    api.get.mockResolvedValue(
      row("applied", { result: { ...answered, thread_id: "main:app_kg" } })
    )
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    fireEvent.click(toggle())
    flush()
    fireEvent.click(screen.getByTestId("agent-handoff-open"))
    expect(api.openThread).toHaveBeenCalledWith("research-main")
  })

  it("does not preview the request as the reply when the answer stayed in the agent's chat", async () => {
    api.get.mockResolvedValue(
      row("applied", { result: { ...answered, answer: "" } })
    )
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    expect(toggle().textContent).toContain("Replied in its own chat.")
    expect(toggle().textContent).not.toContain("Lisbon hotels")
    expect(toggle().getAttribute("aria-label")).toContain(
      "Expand thread with Research agent"
    )
  })

  it("says when the agent is still working or could not reply", async () => {
    api.get.mockResolvedValue(
      row("applied", { result: { ...answered, status: "pending", answer: "" } })
    )
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    expect(thread()?.getAttribute("data-reply-state")).toBe("working")
    expect(toggle().textContent).toContain("working on it")
    // Until there is a reply, the preview is the request.
    expect(toggle().textContent).toContain(
      "Main Agent: What did you find on Lisbon hotels?"
    )
    cleanup()

    api.get.mockResolvedValue(
      row("applied", {
        result: {
          ...answered,
          status: "failed",
          answer: "",
          failure: "upstream 502 from provider",
        },
      })
    )
    renderCard()
    await waitFor(() => expect(thread()).not.toBeNull())
    expect(thread()?.getAttribute("data-reply-state")).toBe("failed")
    fireEvent.click(toggle())
    flush()
    expect(thread()?.textContent).toContain(
      "Research agent couldn’t answer this message."
    )
    expect(thread()?.textContent).not.toContain("upstream 502")
  })

  // The server checks for a passkey before it claims the row and mirrors the
  // claim (`applying`) to every client at once, long before the target agent
  // answers and the Approve request returns.
  const serverClaims = () =>
    applyChatCardRealtimeEvent(
      {
        type: "chat.card.updated",
        data: {
          cardKey: toolApprovalCardKey("approval-1"),
          kind: "tool_approval_proposal",
          cardId: "approval-1",
          status: "applying",
          toolApproval: row("applying"),
        },
      } as Parameters<typeof applyChatCardRealtimeEvent>[0],
      "user-1",
      client
    )

  it("opens the thread as soon as the server claims the approval", async () => {
    let settle!: (value: unknown) => void
    api.approve.mockReturnValue(new Promise((resolve) => (settle = resolve)))
    api.get.mockResolvedValue(row("pending"))
    renderCard()
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    await waitFor(() => expect(approve).toBeEnabled())
    fireEvent.click(approve)
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    // The request is out but the server has not said the message is going.
    expect(thread()).toBeNull()
    expect(document.querySelector("[data-tool-approval]")).not.toBeNull()

    serverClaims()
    flush()
    await waitFor(() =>
      expect(thread()?.getAttribute("data-reply-state")).toBe("sending")
    )
    expect(toggle().textContent).toContain("sending…")

    api.get.mockResolvedValue(row("applied", { result: answered }))
    settle({ ok: row("applied", { result: answered }), err: undefined })
    await waitFor(() =>
      expect(thread()?.getAttribute("data-reply-state")).toBe("answered")
    )
    expect(api.approve).toHaveBeenCalledTimes(1)
    // Focus lands on the thread, not on the removed Approve button.
    await waitFor(() => expect(document.activeElement).toBe(thread()))
  })

  it("waits for the decision on a passkey-gated approval before opening the thread", async () => {
    api.approve.mockReturnValue(new Promise(() => {}))
    api.get.mockResolvedValue(row("pending", { requiresPasskey: true }))
    renderCard()
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    await waitFor(() => expect(approve).toBeEnabled())
    fireEvent.click(approve)
    flush()
    // The card is approving (waiting on the passkey) ...
    await waitFor(() => expect(approve).toBeDisabled())
    // ... and the thread has not opened as if the message were on its way.
    expect(thread()).toBeNull()
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("keeps the approval card while the first Approve may still be asked for a passkey", async () => {
    // The row did not say a passkey was needed; Approve is held, then 428.
    let settle!: (value: unknown) => void
    api.approve.mockReturnValue(new Promise((resolve) => (settle = resolve)))
    api.get.mockResolvedValue(row("pending"))
    renderCard()
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    await waitFor(() => expect(approve).toBeEnabled())
    fireEvent.click(approve)
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    flush()
    // In flight: the card stays, and nothing says the message is sending.
    expect(thread()).toBeNull()
    expect(document.querySelector("[data-tool-approval]")).not.toBeNull()
    expect(document.body.textContent).not.toContain("sending…")

    settle({
      ok: undefined,
      err: new DittoHTTPError(428, "HTTP 428", {
        payload: { status: 428, code: "passkey_required" },
      }),
    })
    await waitFor(() => expect(api.passkeyPrompt).toHaveBeenCalledTimes(1))
    flush()
    expect(thread()).toBeNull()
    expect(document.querySelector("[data-tool-approval]")).not.toBeNull()
    expect(document.body.textContent).not.toContain("sending…")
  })

  it("closes the thread while a passkey the server asked for is being proved", async () => {
    // The row did not say a passkey was needed; Approve answers 428.
    api.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(428, "HTTP 428", {
        payload: { status: 428, code: "passkey_required" },
      }),
    })
    api.get.mockResolvedValue(row("pending"))
    renderCard()
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    await waitFor(() => expect(approve).toBeEnabled())
    fireEvent.click(approve)
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    // The passkey prompt is open (it never resolves here): no "sending" thread.
    await waitFor(() => expect(api.passkeyPrompt).toHaveBeenCalledTimes(1))
    flush()
    expect(thread()).toBeNull()
    expect(document.querySelector("[data-tool-approval]")).not.toBeNull()
  })

  // Records whether the thread was ever drawn, including for a single frame
  // between two assertions.
  const watchThread = () => {
    const seen = { opened: false }
    const observer = new MutationObserver(() => {
      if (thread()) seen.opened = true
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return { seen, stop: () => observer.disconnect() }
  }

  it("keeps the thread closed through the passkey retry, and for good when it fails", async () => {
    // The row did not say a passkey was needed; Approve answers 428.
    api.approve.mockResolvedValueOnce({
      ok: undefined,
      err: new DittoHTTPError(428, "HTTP 428", {
        payload: { status: 428, code: "passkey_required" },
      }),
    })
    // The person proves the passkey; the retry is then held open.
    // The row is read again meanwhile and shows another tool by then.
    api.passkeyPrompt.mockImplementationOnce(async () => {
      await client.refetchQueries()
      flush()
      return { ok: "proof-1", err: undefined }
    })
    let settleRetry!: (value: unknown) => void
    api.approve.mockReturnValueOnce(
      new Promise((resolve) => (settleRetry = resolve))
    )
    api.get
      .mockResolvedValueOnce(row("pending", { shownMark: "mark-1" }))
      .mockResolvedValue(row("pending", { shownMark: "mark-2" }))
    renderCard()
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    await waitFor(() => expect(approve).toBeEnabled())
    const watch = watchThread()
    fireEvent.click(approve)
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(2))
    expect(api.approve.mock.calls[1]?.[1]).toMatchObject({
      passkeyProof: "proof-1",
    })
    // Both approve the row that was on the screen, not the newer one.
    expect(api.get.mock.calls.length).toBeGreaterThan(1)
    expect(api.approve.mock.calls.map((call) => call[1].shownMark)).toEqual([
      "mark-1",
      "mark-1",
    ])
    flush()
    // The retry is out and the row still reads pending: nothing is sending.
    expect(thread()).toBeNull()
    expect(document.querySelector("[data-tool-approval]")).not.toBeNull()
    expect(document.body.textContent).not.toContain("sending…")

    settleRetry({
      ok: undefined,
      err: new DittoHTTPError(500, "HTTP 500", {
        payload: { status: 500, code: "internal" },
      }),
    })
    await waitFor(() => expect(approve).toBeEnabled())
    flush()
    watch.stop()
    expect(watch.seen.opened).toBe(false)
    expect(thread()).toBeNull()
    expect(document.querySelector("[data-tool-approval]")).not.toBeNull()
  })

  it("keeps the thread closed while a failed approval's row is re-read", async () => {
    api.approve.mockResolvedValue({
      ok: undefined,
      err: new DittoHTTPError(500, "HTTP 500", {
        payload: { status: 500, code: "internal" },
      }),
    })
    api.get.mockResolvedValue(row("pending"))
    renderCard()
    const approve = await screen.findByRole("button", { name: /^approve$/i })
    await waitFor(() => expect(approve).toBeEnabled())
    // The re-read after the failure is held open.
    let settleRefetch!: (value: unknown) => void
    const refetchCalls = api.get.mock.calls.length
    api.get.mockReturnValue(new Promise((resolve) => (settleRefetch = resolve)))
    const watch = watchThread()
    fireEvent.click(approve)
    flush()
    await waitFor(() => expect(api.approve).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(api.get.mock.calls.length).toBeGreaterThan(refetchCalls)
    )
    flush()
    expect(thread()).toBeNull()
    expect(document.body.textContent).not.toContain("sending…")

    settleRefetch(row("pending"))
    await waitFor(() => expect(approve).toBeEnabled())
    flush()
    watch.stop()
    expect(watch.seen.opened).toBe(false)
    expect(document.querySelector("[data-tool-approval]")).not.toBeNull()
  })

  it("keeps the approval card when the person rejected the message", async () => {
    api.get.mockResolvedValue(row("rejected"))
    renderCard()
    await waitFor(() =>
      expect(
        screen.getByText("Rejected. Nothing was sent or changed.")
      ).toBeInTheDocument()
    )
    expect(thread()).toBeNull()
  })

  it("keeps today's approval card while agent_direct_messaging is off", async () => {
    api.flags = {}
    api.get.mockResolvedValue(row("applied", { result: answered }))
    renderCard()
    await waitFor(() =>
      expect(
        screen.getByText("Approved. Ditto is picking it up from here.")
      ).toBeInTheDocument()
    )
    expect(thread()).toBeNull()
  })
})
