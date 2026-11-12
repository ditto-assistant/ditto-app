import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import type { JSX } from "@solidjs/web"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  CardChatProvider,
  CardOutcomeProvider,
  useCardOutcome,
} from "./cardOutcome"

const api = vi.hoisted(() => ({
  report: vi.fn(
    async (
      _uid: string,
      _toolCallId: string,
      _outcome: unknown
    ): Promise<{ ok?: { status: string }; err?: Error }> => ({
      ok: { status: "accepted" },
    })
  ),
}))

vi.mock("@/api/chatCardOutcome", () => ({ reportChatCardOutcome: api.report }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "app_g_user-1",
}))

// ChatFeed provides the chat it shows; cards outside it get none.
function InChat(props: { children: JSX.Element }) {
  return (
    <CardChatProvider sessionId={() => "agent-7"}>
      {props.children}
    </CardChatProvider>
  )
}

function Card(props: { title?: string }) {
  const report = useCardOutcome()
  return (
    <button
      type="button"
      onClick={() => report("approved", props.title ?? "Delete Quick Reply")}
    >
      decide
    </button>
  )
}

describe("useCardOutcome", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("reports the decision once, for the chat the card was drawn in", () => {
    render(() => (
      <InChat>
        <CardOutcomeProvider
          scope={{
            kind: "composio_action_proposal",
            toolCallId: "code:run1:1",
          }}
        >
          <Card />
        </CardOutcomeProvider>
      </InChat>
    ))
    fireEvent.click(screen.getByRole("button"))
    fireEvent.click(screen.getByRole("button"))
    expect(api.report).toHaveBeenCalledTimes(1)
    expect(api.report).toHaveBeenCalledWith("user-1", "code:run1:1", {
      kind: "composio_action_proposal",
      decision: "approved",
      title: "Delete Quick Reply",
      sessionId: "agent-7",
      kgId: "app_g_user-1",
    })
  })

  it("names the provider a key card saved for (DITTO-2731)", () => {
    function KeyCard() {
      const report = useCardOutcome()
      return (
        <button
          type="button"
          onClick={() =>
            report("saved", undefined, { provider: "chutes", binding: "b1" })
          }
        >
          save
        </button>
      )
    }
    render(() => (
      <InChat>
        <CardOutcomeProvider
          scope={{ kind: "provider_key_card", toolCallId: "call-9" }}
        >
          <KeyCard />
        </CardOutcomeProvider>
      </InChat>
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(api.report).toHaveBeenCalledWith("user-1", "call-9", {
      kind: "provider_key_card",
      decision: "saved",
      title: undefined,
      sessionId: "agent-7",
      kgId: "app_g_user-1",
      provider: "chutes",
      binding: "b1",
    })
  })

  it("prefers the card's own thread when the runtime names one", () => {
    render(() => (
      <InChat>
        <CardOutcomeProvider
          scope={{
            kind: "feedback_proposal",
            toolCallId: "call-1",
            conversationThreadID: "main",
          }}
        >
          <Card />
        </CardOutcomeProvider>
      </InChat>
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(api.report.mock.calls[0]?.[2]).toMatchObject({ sessionId: "main" })
  })

  it("reports nothing outside a card scope or without a tool call id", () => {
    render(() => (
      <InChat>
        <Card />
      </InChat>
    ))
    fireEvent.click(screen.getByRole("button"))
    cleanup()
    render(() => (
      <InChat>
        <CardOutcomeProvider scope={{ kind: "feedback_proposal" }}>
          <Card />
        </CardOutcomeProvider>
      </InChat>
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(api.report).not.toHaveBeenCalled()
  })

  it("reports nothing when the card is in no known chat, rather than Main", () => {
    // A memory modal or a temporary chat: no ChatFeed, no thread on the card.
    render(() => (
      <CardOutcomeProvider
        scope={{ kind: "feedback_proposal", toolCallId: "call-1" }}
      >
        <Card />
      </CardOutcomeProvider>
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(api.report).not.toHaveBeenCalled()
  })

  it("sends the report again after one that did not reach the backend", async () => {
    api.report.mockResolvedValueOnce({ err: new Error("offline") })
    render(() => (
      <InChat>
        <CardOutcomeProvider
          scope={{ kind: "feedback_proposal", toolCallId: "call-1" }}
        >
          <Card />
        </CardOutcomeProvider>
      </InChat>
    ))
    fireEvent.click(screen.getByRole("button"))
    await waitFor(() => expect(api.report).toHaveBeenCalledTimes(1))
    // Let the failed result unlatch the callback.
    await Promise.resolve()
    await Promise.resolve()
    fireEvent.click(screen.getByRole("button"))
    await waitFor(() => expect(api.report).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole("button"))
    await Promise.resolve()
    expect(api.report).toHaveBeenCalledTimes(2)
  })

  it("clips a long title by code point, never splitting an emoji", () => {
    render(() => (
      <InChat>
        <CardOutcomeProvider
          scope={{ kind: "feedback_proposal", toolCallId: "call-1" }}
        >
          <Card title={`${"x".repeat(119)}😀tail`} />
        </CardOutcomeProvider>
      </InChat>
    ))
    fireEvent.click(screen.getByRole("button"))
    const sent = api.report.mock.calls[0]?.[2] as { title: string }
    expect(sent.title).toBe(`${"x".repeat(119)}😀`)
  })
})
