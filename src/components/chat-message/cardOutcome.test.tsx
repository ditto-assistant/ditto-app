import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CardOutcomeProvider, useCardOutcome } from "./cardOutcome"

const api = vi.hoisted(() => ({
  report: vi.fn(
    async (_uid: string, _toolCallId: string, _outcome: unknown) => ({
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
vi.mock("@/hooks/useThreads", () => ({
  useOptionalThreads: () => ({ activeThreadId: () => "agent-7" }),
}))

function Card() {
  const report = useCardOutcome()
  return (
    <button
      type="button"
      onClick={() => report("approved", "Delete Quick Reply")}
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
      <CardOutcomeProvider
        scope={{ kind: "composio_action_proposal", toolCallId: "code:run1:1" }}
      >
        <Card />
      </CardOutcomeProvider>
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

  it("prefers the card's own thread when the runtime names one", () => {
    render(() => (
      <CardOutcomeProvider
        scope={{
          kind: "feedback_proposal",
          toolCallId: "call-1",
          conversationThreadID: "main",
        }}
      >
        <Card />
      </CardOutcomeProvider>
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(api.report.mock.calls[0]?.[2]).toMatchObject({ sessionId: "main" })
  })

  it("reports nothing outside a card scope or without a tool call id", () => {
    render(() => <Card />)
    fireEvent.click(screen.getByRole("button"))
    cleanup()
    render(() => (
      <CardOutcomeProvider scope={{ kind: "feedback_proposal" }}>
        <Card />
      </CardOutcomeProvider>
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(api.report).not.toHaveBeenCalled()
  })
})
