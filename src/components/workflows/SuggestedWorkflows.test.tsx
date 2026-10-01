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
import { createSignal, type JSX, Show, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SuggestedWorkflows, UNDO_MS } from "./SuggestedWorkflows"

const state = vi.hoisted(() => ({
  list: [] as unknown[],
  listPending: undefined as Promise<unknown> | undefined,
  answer: vi.fn(),
  draft: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => {
    if (url === "/api/v2/users/u1/workflow-recommendations")
      return (
        state.listPending ?? Promise.resolve({ recommendations: state.list })
      )
    return Promise.reject(new Error(`Unexpected request ${url}`))
  },
}))
vi.mock("@/api/workflowRecommendations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workflowRecommendations")>()),
  setWorkflowRecommendationStatus: state.answer,
  draftWorkflowFromRecommendation: state.draft,
}))
vi.mock("@/lib/errors", () => ({ notifyError: state.notifyError }))
vi.mock("@/components/ui/button", () => ({
  Button: (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props} />
  ),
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
      <Suspense fallback={<p data-testid="suspended">Suspended</p>}>
        <p>Page</p>
        <SuggestedWorkflows
          onDraft={onDraft}
          onOpenChat={onOpenChat}
          {...props}
        />
      </Suspense>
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
    const chats = document.getElementById(
      seeChats.getAttribute("aria-controls") ?? ""
    ) as HTMLElement
    expect(within(chats).getAllByRole("listitem")).toHaveLength(3)
    fireEvent.click(within(chats).getByRole("button", { name: /PR digest/ }))
    expect(onOpenChat).toHaveBeenCalledWith("imported-1")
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
    expect(within(first).getByRole("status")).toHaveTextContent(
      "Won't suggest this again."
    )
    expect(screen.queryByText("Suggestion 1")).not.toBeInTheDocument()
    fireEvent.click(within(first).getByRole("button", { name: "Undo" }))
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
    vi.advanceTimersByTime(UNDO_MS - 100)
    expect(state.answer).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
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
    setShown(false)
    expect(state.answer).toHaveBeenCalledWith("u1", "rec-1", "muted")
  })

  it("keeps the suggestion open when drafting fails", async () => {
    state.list = [rec(1)]
    state.draft.mockResolvedValue({ err: new Error("boom") })
    const { onDraft } = renderSection()
    fireEvent.click(await screen.findByRole("button", { name: "Create" }))
    await waitFor(() => expect(state.notifyError).toHaveBeenCalled())
    expect(onDraft).not.toHaveBeenCalled()
    expect(state.answer).not.toHaveBeenCalled()
    expect(screen.getByText("Suggestion 1")).toBeInTheDocument()
  })
})
