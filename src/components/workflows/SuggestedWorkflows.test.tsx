/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, Loading, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import { DRAFT_TIMEOUT_MS } from "@/components/chat-message/useSaveAsWorkflow"
import { DittoHTTPError } from "@/types/errors"
import { SuggestedWorkflows, UNDO_MS } from "./SuggestedWorkflows"
import type { ComponentProps } from "@solidjs/web"

const state = vi.hoisted(() => ({
  list: [] as unknown[],
  listPending: undefined as Promise<unknown> | undefined,
  answer: vi.fn(),
  draft: vi.fn(),
  notifyError: vi.fn(),
  // GET …/conversations/:pairId, to tell a deleted chat from a live one.
  pairLookup: vi.fn(),
  listFetches: 0,
  toastError: vi.fn(),
  track: vi.fn(),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/lib/analytics", () => ({ track: state.track }))
vi.mock("@/lib/toast", () => ({ toast: { error: state.toastError } }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => {
    if (url === "/api/v2/users/u1/workflow-recommendations") {
      state.listFetches += 1
      return (
        state.listPending ?? Promise.resolve({ recommendations: state.list })
      )
    }
    return Promise.reject(new Error(`Unexpected request ${url}`))
  },
  fetchDittoAPI: (url: string) => state.pairLookup(url),
}))
vi.mock("@/api/workflowRecommendations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workflowRecommendations")>()),
  setWorkflowRecommendationStatus: state.answer,
  draftWorkflowFromRecommendation: state.draft,
}))
vi.mock("@/lib/errors", () => ({ notifyError: state.notifyError }))
vi.mock("@/components/ui/button", () => ({
  Button: (props: ComponentProps<"button">) => <button {...props} />,
  buttonVariants: () => "",
}))

const rec = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `rec-${n}`,
  title: `Suggestion ${n}`,
  summary: "",
  why: `Why ${n}`,
  confidence: 0.9,
  cadence: { kind: "irregular", note: "" },
  occurrences: [
    {
      pairId: `p${n}`,
      sessionId: `s${n}`,
      title: `Chat ${n}`,
      at: "2026-09-21T09:00:00Z",
      sourceKind: "chat",
    },
  ],
  status: "open",
  ...extra,
})

function renderSection(
  props: Partial<Parameters<typeof SuggestedWorkflows>[0]> = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const onDraft = vi.fn()
  const onOpenChat = vi.fn()
  const result = render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p data-testid="suspended">Suspended</p>}>
        <p>Page</p>
        <SuggestedWorkflows
          onDraft={onDraft}
          onOpenChat={onOpenChat}
          {...props}
        />
      </Loading>
    </QueryClientProvider>
  ))
  return { ...result, client, onDraft, onOpenChat }
}

beforeEach(() => {
  state.list = []
  state.listPending = undefined
  state.answer.mockReset().mockResolvedValue({ ok: undefined })
  state.draft.mockReset()
  state.notifyError.mockReset()
  state.pairLookup.mockReset().mockResolvedValue({ ok: {} })
  state.toastError.mockReset()
  state.track.mockReset()
  state.listFetches = 0
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("SuggestedWorkflows", () => {
  it("renders nothing at all, and never suspends, while loading or when empty", async () => {
    let resolve!: (value: unknown) => void
    state.listPending = new Promise((done) => {
      resolve = done
    })
    const { container, client } = renderSection()
    expect(screen.queryByTestId("suspended")).not.toBeInTheDocument()
    expect(screen.getByText("Page")).toBeVisible()
    expect(container.querySelector("section")).toBeNull()
    resolve({ recommendations: [] })
    await waitFor(() =>
      expect(
        client.getQueryState(["workflow-recommendations", "u1"])?.dataUpdatedAt
      ).toBeGreaterThan(0)
    )
    expect(container.querySelector("section")).toBeNull()
    expect(screen.queryByText("Suggested for you")).not.toBeInTheDocument()
  })

  it("shows at most three, with Show more for the rest", async () => {
    state.list = [1, 2, 3, 4, 5].map((n) => rec(n))
    renderSection()
    expect(await screen.findByText("Suggested for you")).toBeVisible()
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(3)
    expect(screen.queryByText("Suggestion 4")).not.toBeInTheDocument()

    const more = screen.getByRole("button", { name: "Show more" })
    expect(more).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(more)
    flush()
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(5)
    expect(screen.getByRole("button", { name: "Show fewer" })).toHaveAttribute(
      "aria-expanded",
      "true"
    )
  })

  it("has no Show more for three or fewer", async () => {
    state.list = [1, 2, 3].map((n) => rec(n))
    renderSection()
    await screen.findByText("Suggestion 3")
    expect(
      screen.queryByRole("button", { name: "Show more" })
    ).not.toBeInTheDocument()
  })

  it("shows the why, the evidence, the rhythm and the dated chats", async () => {
    state.list = [
      rec(1, {
        why: "Every Monday you ask what merged.",
        cadence: { kind: "weekly", note: "Mondays" },
        occurrences: [
          {
            pairId: "p2",
            sessionId: "s2",
            title: "What merged this week",
            at: "2026-09-28T09:00:00Z",
            sourceKind: "chat",
          },
          {
            pairId: "p1",
            sessionId: "imported-1",
            title: "PR digest",
            at: "2026-09-02T09:00:00Z",
            sourceKind: "imported",
          },
          {
            pairId: "p0",
            sessionId: "",
            title: "Digest notes",
            at: "2026-09-01T09:00:00Z",
            sourceKind: "document",
          },
        ],
      }),
    ]
    const { onOpenChat } = renderSection()
    expect(
      await screen.findByText("Every Monday you ask what merged.")
    ).toBeVisible()
    expect(
      screen.getByText(/^You asked for this 3 times since Sep 1/)
    ).toBeVisible()
    expect(screen.getByText("Looks weekly · Mondays")).toBeVisible()

    const seeChats = screen.getByRole("button", { name: "Show chats" })
    expect(seeChats).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(seeChats)
    flush()
    const chats = document.getElementById(
      seeChats.getAttribute("aria-controls") ?? ""
    ) as HTMLElement
    expect(within(chats).getAllByRole("listitem")).toHaveLength(3)
    fireEvent.click(within(chats).getByRole("button", { name: /PR digest/ }))
    flush()
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith("imported-1"))
    // The chat was checked by the turn the suggestion came from.
    expect(state.pairLookup).toHaveBeenCalledWith(
      "/api/v2/users/u1/conversations/p1"
    )
    expect(within(chats).getByText("Imported")).toBeVisible()
    // A document has no chat to open: listed, not a link.
    expect(
      within(chats).queryByRole("button", { name: /Digest notes/ })
    ).not.toBeInTheDocument()
    expect(within(chats).getByText("Digest notes")).toBeVisible()
  })

  it("Don't suggest this leaves a receipt with Undo, and Undo sends nothing", async () => {
    state.list = [rec(1), rec(2)]
    renderSection()
    await screen.findByText("Suggestion 1")
    vi.useFakeTimers()
    const first = screen.getByText("Suggestion 1").closest("li") as HTMLElement
    fireEvent.click(
      within(first).getByRole("button", { name: "Don't suggest this" })
    )
    flush()
    expect(within(first).getByRole("status")).toHaveTextContent(
      "Won't suggest tasks like this one again."
    )
    expect(screen.queryByText("Suggestion 1")).not.toBeInTheDocument()
    fireEvent.click(within(first).getByRole("button", { name: "Undo" }))
    flush()
    expect(screen.getByText("Suggestion 1")).toBeInTheDocument()
    vi.advanceTimersByTime(UNDO_MS + 100)
    expect(state.answer).not.toHaveBeenCalled()
  })

  it("Don't suggest this is recorded as muted (it never comes back) once Undo has passed", async () => {
    state.list = [rec(1), rec(2)]
    renderSection()
    await screen.findByText("Suggestion 1")
    vi.useFakeTimers()
    const first = screen.getByText("Suggestion 1").closest("li") as HTMLElement
    fireEvent.click(
      within(first).getByRole("button", { name: "Don't suggest this" })
    )
    flush()
    vi.advanceTimersByTime(UNDO_MS - 100)
    expect(state.answer).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    flush()
    expect(state.answer).toHaveBeenCalledWith("u1", "rec-1", "muted")
    expect(state.answer).not.toHaveBeenCalledWith("u1", "rec-1", "dismissed")
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
    expect(screen.getByText("Suggestion 2")).toBeInTheDocument()
  })

  it("sends a pending Don't suggest this when the page is left", async () => {
    state.list = [rec(1)]
    const [shown, setShown] = createSignal(true)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Show when={shown()}>
          <SuggestedWorkflows onDraft={vi.fn()} onOpenChat={vi.fn()} />
        </Show>
      </QueryClientProvider>
    ))
    await screen.findByText("Suggestion 1")
    fireEvent.click(screen.getByRole("button", { name: "Don't suggest this" }))
    flush()
    setShown(false)
    flush()
    expect(state.answer).toHaveBeenCalledWith("u1", "rec-1", "muted")
  })

  it("keeps the suggestion open when drafting fails", async () => {
    state.list = [rec(1)]
    state.draft.mockResolvedValue({ err: new Error("boom") })
    const { onDraft } = renderSection()
    fireEvent.click(await screen.findByRole("button", { name: "Review" }))
    flush()
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    expect(onDraft).not.toHaveBeenCalled()
    expect(state.answer).not.toHaveBeenCalled()
    expect(screen.getByText("Suggestion 1")).toBeInTheDocument()
  })

  it("says a deleted chat was deleted instead of opening it blank", async () => {
    state.list = [rec(1)]
    state.pairLookup.mockResolvedValue({
      err: new DittoHTTPError(404, "memory not found"),
    })
    const { onOpenChat } = renderSection()
    fireEvent.click(await screen.findByRole("button", { name: "Show chats" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Chat 1/ }))
    flush()
    expect(await screen.findByText("This chat was deleted")).toBeVisible()
    expect(onOpenChat).not.toHaveBeenCalled()
    // No longer a link to nowhere.
    expect(screen.queryByRole("button", { name: /Chat 1/ })).toBeNull()
  })

  it("opens the chat when the check itself fails (only a clear 404 means deleted)", async () => {
    state.list = [rec(1)]
    state.pairLookup.mockResolvedValue({
      err: new DittoHTTPError(503, "unavailable"),
    })
    const { onOpenChat } = renderSection()
    fireEvent.click(await screen.findByRole("button", { name: "Show chats" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Chat 1/ }))
    flush()
    await waitFor(() => expect(onOpenChat).toHaveBeenCalledWith("s1"))
    expect(screen.queryByText("This chat was deleted")).toBeNull()
  })

  const drafted = {
    ok: {
      name: "Weekly PR digest",
      description: "",
      steps: [{ name: "Gather", kind: "agentic", goal: "Gather PRs" }],
      edges: [],
      inputSchema: [],
      issues: null,
      source: { sessionId: "s1", pairIds: ["p1"] },
      toolsNotInTrace: [],
    },
  }

  it("Create opens the draft without using the suggestion up", async () => {
    state.list = [rec(1)]
    state.draft.mockResolvedValue(drafted)
    const { onDraft } = renderSection()
    fireEvent.click(await screen.findByRole("button", { name: "Review" }))
    flush()
    await waitFor(() => expect(onDraft).toHaveBeenCalledOnce())
    expect(state.draft.mock.calls[0][2]).toMatchObject({
      entry: "recommendation",
    })
    // What to accept once the workflow is really created.
    expect(onDraft.mock.calls[0][0].origin).toEqual({
      entry: "recommendation",
      recommendationId: "rec-1",
    })
    // Not accepted, and still listed: cancelling the review loses nothing.
    expect(state.answer).not.toHaveBeenCalled()
    expect(screen.getByText("Suggestion 1")).toBeInTheDocument()
    expect(state.track).toHaveBeenCalledWith("workflows", {
      action: "draft_started",
      entry: "recommendation",
    })
  })

  it("records a draft that started from the starter prompt as such", async () => {
    state.list = [rec(1)]
    state.draft.mockResolvedValue(drafted)
    const { onDraft } = renderSection({ starterId: () => "rec-1" })
    fireEvent.click(await screen.findByRole("button", { name: "Review" }))
    flush()
    await waitFor(() => expect(onDraft).toHaveBeenCalledOnce())
    expect(state.draft.mock.calls[0][2]).toMatchObject({ entry: "starter" })
    expect(onDraft.mock.calls[0][0].origin.entry).toBe("starter")
  })

  it("can be cancelled while it drafts", async () => {
    state.list = [rec(1)]
    let finish: (value: unknown) => void = () => {}
    state.draft.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const { onDraft } = renderSection()
    fireEvent.click(await screen.findByRole("button", { name: "Review" }))
    flush()
    expect(screen.getByRole("button", { name: /Drafting/ })).toBeDisabled()
    // The way out replaces "Don't suggest this" while it drafts.
    expect(
      screen.queryByRole("button", { name: "Don't suggest this" })
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    expect(
      await screen.findByRole("button", { name: "Review" })
    ).not.toBeDisabled()
    expect(state.draft.mock.calls[0][2].signal.aborted).toBe(true)
    finish(drafted)
    await Promise.resolve()
    expect(onDraft).not.toHaveBeenCalled()
    expect(state.toastError).not.toHaveBeenCalled()
    expect(screen.getByText("Suggestion 1")).toBeInTheDocument()
  })

  it("gives up drafting after a minute with a plain message", async () => {
    state.list = [rec(1)]
    state.draft.mockReturnValue(new Promise(() => {}))
    const { onDraft } = renderSection()
    const create = await screen.findByRole("button", { name: "Review" })
    vi.useFakeTimers()
    fireEvent.click(create)
    flush()
    await vi.advanceTimersByTimeAsync(DRAFT_TIMEOUT_MS)
    expect(state.toastError).toHaveBeenCalledExactlyOnceWith(
      "Drafting took too long",
      {
        description:
          "Drafting took too long and was stopped. Nothing was saved. Try again.",
      }
    )
    expect(screen.getByRole("button", { name: "Review" })).not.toBeDisabled()
    expect(onDraft).not.toHaveBeenCalled()
  })

  it("is not there, and asks for nothing, with workflow_recommendations off", async () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_recommendations: false })
    flush()
    state.list = [rec(1), rec(2)]
    const { container } = renderSection()
    await new Promise((done) => setTimeout(done, 20))
    expect(screen.queryByTestId("suspended")).not.toBeInTheDocument()
    expect(container.querySelector("section")).toBeNull()
    expect(screen.queryByText("Suggested for you")).not.toBeInTheDocument()
    expect(state.listFetches).toBe(0)
    // On: the section appears.
    setTestFlags(WORKFLOW_FLAGS_ON)
    flush()
    expect(await screen.findByText("Suggested for you")).toBeVisible()
  })
})
