import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RecipeThreadSynthesisSchema } from "@/api/recipes"
import type {
  WorkflowSuggestion,
  WorkflowSuggestionAnswer,
} from "@/api/workflowSuggestions"
import {
  clearWorkflowSuggestions,
  workflowSuggestionFor,
} from "@/lib/workflowSuggestions"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import { WorkflowSuggestionChip } from "./WorkflowSuggestionChip"

const mocks = vi.hoisted(() => ({
  setStatus: vi.fn(),
  synthesize: vi.fn(),
  openTarget: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/api/workflowSuggestions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/workflowSuggestions")>()
  return { ...actual, setWorkflowSuggestionStatus: mocks.setStatus }
})

vi.mock("@/api/recipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/recipes")>()
  return { ...actual, synthesizeRecipeFromThread: mocks.synthesize }
})

vi.mock("@/components/workflows/workflowNavigation", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/workflows/workflowNavigation")
    >()
  return { ...actual, openWorkflowTarget: mocks.openTarget }
})

vi.mock("@/lib/errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errors")>()
  return { ...actual, notifyError: mocks.notifyError }
})

const open: WorkflowSuggestion = {
  version: 1,
  status: "open",
  stepCount: 14,
  toolCount: 6,
  integrations: ["github"],
  title: "Weekly PR digest",
  signature: "github__list_pull_requests",
}
const source = { sessionId: "main", pairId: "pair-1" }

// The server echoes the recorded status; the chip renders from that.
function echo(status: WorkflowSuggestionAnswer) {
  return Promise.resolve({
    ok: { pairId: "pair-1", suggestion: { ...open, status } },
  })
}

/** Render the chip the way MessageRow does: from the latest known state. */
function renderChip(initial: WorkflowSuggestion = open) {
  const client = new QueryClient()
  const result = render(() => (
    <QueryClientProvider client={client}>
      <WorkflowSuggestionChip
        source={source}
        suggestion={
          workflowSuggestionFor(source.pairId, {
            workflowSuggestion: initial,
          })!
        }
      />
    </QueryClientProvider>
  ))
  return { client, ...result }
}

const button = (name: RegExp) => screen.getByRole("button", { name })

// A stand-in IntersectionObserver the test drives by hand.
type Sighting = { isIntersecting: boolean; intersectionRatio: number }
let observers: {
  callback: (entries: Sighting[]) => void
  disconnected: boolean
}[] = []
const sight = (ratio: number) => {
  for (const observer of observers)
    if (!observer.disconnected)
      observer.callback([
        { isIntersecting: ratio > 0, intersectionRatio: ratio },
      ])
}

beforeEach(() => {
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
  observers = []
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private readonly entry: (typeof observers)[number]
      constructor(callback: (entries: Sighting[]) => void) {
        this.entry = { callback, disconnected: false }
        observers.push(this.entry)
      }
      observe() {}
      unobserve() {}
      disconnect() {
        this.entry.disconnected = true
      }
    }
  )
  mocks.setStatus.mockImplementation(
    (_uid: string, _pair: string, status: WorkflowSuggestionAnswer) =>
      echo(status)
  )
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  clearWorkflowSuggestions()
})

describe("WorkflowSuggestionChip", () => {
  it("asks without promising a step count, with one primary and outlined options", () => {
    renderChip()
    expect(
      screen.getByText("Want to do this again later? Save it as a workflow.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/14/)).not.toBeInTheDocument()
    // Save is the one filled action; the others are outlined buttons.
    expect(button(/Save as workflow/)).toHaveClass("bg-primary")
    for (const name of [/Not now/, /Don't suggest this/]) {
      expect(button(name)).not.toHaveClass("bg-primary")
      expect(button(name)).toHaveClass("border")
    }
    // Every action is a 44px target.
    for (const name of [/Save as workflow/, /Not now/, /Don't suggest this/]) {
      expect(button(name)).toHaveClass("min-h-11", "min-w-11")
    }
    // On a phone "Don't suggest this" waits in a small menu, so the row
    // stays on one line.
    expect(button(/Don't suggest this/).parentElement).toHaveClass(
      "hidden",
      "sm:inline-flex"
    )
    expect(button(/More options/)).toHaveClass("sm:hidden")
    // It says what it covers, and the button is described by that.
    const help = screen.getByText("for tasks like this one")
    expect(button(/Don't suggest this/)).toHaveAttribute(
      "aria-describedby",
      help.id
    )
    expect(
      screen.getByRole("group", { name: "Workflow suggestion" })
    ).toBeInTheDocument()
  })

  it("keeps a small Save as workflow in its place once answered", () => {
    for (const status of ["accepted", "dismissed", "muted"] as const) {
      const { unmount } = renderChip({ ...open, status })
      expect(screen.queryByRole("group")).not.toBeInTheDocument()
      expect(screen.queryByText(/Won't suggest/)).not.toBeInTheDocument()
      expect(button(/Save as workflow/)).toBeInTheDocument()
      expect(screen.queryByRole("button", { name: /Not now/ })).toBeNull()
      unmount()
    }
  })

  it("Not now records dismissed and closes the chip", async () => {
    renderChip()
    fireEvent.click(button(/Not now/))
    flush()
    expect(button(/Not now/)).toHaveAttribute("aria-busy", "true")
    await vi.waitFor(() =>
      expect(screen.queryByRole("group")).not.toBeInTheDocument()
    )
    // Saving stays under the reply, not only at the top of a long one.
    expect(button(/Save as workflow/)).not.toHaveClass("bg-primary")
    expect(mocks.setStatus).toHaveBeenCalledWith(
      "user-1",
      "pair-1",
      "dismissed"
    )
    expect(workflowSuggestionFor("pair-1")?.status).toBe("dismissed")
    expect(screen.queryByText(/Won't suggest/)).not.toBeInTheDocument()
  })

  it("Don't suggest this records muted and settles into a one-line receipt", async () => {
    renderChip()
    fireEvent.click(button(/Don't suggest this/))
    flush()
    expect(
      await screen.findByText("Won't suggest tasks like this one again.")
    ).toBeInTheDocument()
    expect(mocks.setStatus).toHaveBeenCalledWith("user-1", "pair-1", "muted")
    expect(screen.queryByRole("group")).not.toBeInTheDocument()
    expect(workflowSuggestionFor("pair-1")?.status).toBe("muted")
  })

  it("on a phone, Don't suggest this is in the More options menu", async () => {
    renderChip()
    const more = button(/More options/)
    fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(more, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(more)
    flush()
    const item = await screen.findByRole("menuitem", {
      name: /Don't suggest this\s*for tasks like this one/,
    })
    fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(item)
    flush()
    expect(
      await screen.findByText("Won't suggest tasks like this one again.")
    ).toBeInTheDocument()
    expect(mocks.setStatus).toHaveBeenCalledWith("user-1", "pair-1", "muted")
  })

  it("renders the status the server recorded, not the one it asked for", async () => {
    // accepted is terminal: a late mute returns accepted unchanged.
    mocks.setStatus.mockImplementation(() => echo("accepted"))
    renderChip()
    fireEvent.click(button(/Don't suggest this/))
    flush()
    await vi.waitFor(() =>
      expect(screen.queryByRole("group")).not.toBeInTheDocument()
    )
    expect(screen.queryByText(/Won't suggest/)).not.toBeInTheDocument()
    expect(workflowSuggestionFor("pair-1")?.status).toBe("accepted")
  })

  it("keeps the offer open and shows the shared error toast when an answer fails", async () => {
    const err = new Error("pq: no rows")
    mocks.setStatus.mockResolvedValue({ err })
    renderChip()
    fireEvent.click(button(/Not now/))
    flush()
    await vi.waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0][0]).toBe(err)
    expect(button(/Not now/)).not.toBeDisabled()
    expect(screen.queryByText(/pq: no rows/)).not.toBeInTheDocument()
  })

  it("Save as workflow drafts from this turn and opens the editor; opening is not an answer", async () => {
    mocks.synthesize.mockResolvedValue({
      ok: RecipeThreadSynthesisSchema.parse({
        name: "Weekly PR digest",
        steps: [{ name: "Gather", kind: "agentic", goal: "Gather PRs" }],
        issues: null,
        source: { sessionId: "main", pairIds: ["pair-1"] },
        toolsNotInTrace: [],
      }),
    })
    renderChip()
    fireEvent.click(button(/Save as workflow/))
    flush()
    await vi.waitFor(() => expect(mocks.openTarget).toHaveBeenCalledOnce())
    expect(mocks.synthesize.mock.calls[0].slice(0, 2)).toEqual([
      "user-1",
      { sessionId: "main", anchorPairId: "pair-1", entry: "chip" },
    ])
    const pending = mocks.openTarget.mock.calls[0][0].draft
    expect(pending.draft.name).toBe("Weekly PR digest")
    // The draft carries what to accept once the workflow is created.
    expect(pending.origin).toEqual({
      entry: "chip",
      suggestionPairId: "pair-1",
    })
    // Nothing was recorded, and the offer is still here if they cancel.
    expect(mocks.setStatus).not.toHaveBeenCalled()
    expect(
      screen.getByRole("group", { name: "Workflow suggestion" })
    ).toBeInTheDocument()
    expect(workflowSuggestionFor("pair-1")?.status ?? "open").toBe("open")
  })

  it("can be cancelled while it drafts, and nothing opens", async () => {
    let finish: (value: unknown) => void = () => {}
    mocks.synthesize.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    renderChip()
    fireEvent.click(button(/Save as workflow/))
    flush()
    expect(button(/Drafting/)).toBeDisabled()
    // The answers give way to the way out.
    expect(screen.queryByRole("button", { name: /Not now/ })).toBeNull()
    fireEvent.click(button(/^Cancel$/))
    flush()
    await vi.waitFor(() =>
      expect(button(/Save as workflow/)).not.toBeDisabled()
    )
    expect(mocks.synthesize.mock.calls[0][2]).toBeInstanceOf(AbortSignal)
    expect(mocks.synthesize.mock.calls[0][2].aborted).toBe(true)
    // A late answer to the abandoned request changes nothing.
    finish({ err: new Error("aborted") })
    await Promise.resolve()
    expect(mocks.openTarget).not.toHaveBeenCalled()
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("reports the chip seen once, after half of it has been on screen for a second", async () => {
    vi.useFakeTimers()
    renderChip()
    // Barely on screen: not seen, however long.
    sight(0.3)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(mocks.setStatus).not.toHaveBeenCalled()
    // Half on screen, but scrolled away before the second is up.
    sight(0.6)
    await vi.advanceTimersByTimeAsync(900)
    sight(0)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(mocks.setStatus).not.toHaveBeenCalled()
    // Half on screen for a full second.
    sight(0.6)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(mocks.setStatus).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "pair-1",
      "seen"
    )
    // Seen is not an answer: the offer still asks.
    expect(
      screen.getByRole("group", { name: "Workflow suggestion" })
    ).toBeInTheDocument()
    // Never twice, on this mount or the next.
    sight(1)
    await vi.advanceTimersByTimeAsync(3_000)
    cleanup()
    renderChip()
    sight(1)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(mocks.setStatus).toHaveBeenCalledOnce()
  })

  it("does not report an answered offer seen", async () => {
    vi.useFakeTimers()
    renderChip({ ...open, status: "dismissed" })
    sight(1)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(mocks.setStatus).not.toHaveBeenCalled()
  })

  it("is not there with workflow_inline_suggestions off, whatever the metadata says", async () => {
    vi.useFakeTimers()
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_inline_suggestions: false })
    flush()
    const { container } = renderChip()
    expect(screen.queryByRole("group")).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
    expect(container.textContent).toBe("")
    sight(1)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(mocks.setStatus).not.toHaveBeenCalled()
  })

  it("is not there with workflow_from_chat off (its one action could not work)", () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_from_chat: false })
    flush()
    for (const status of ["open", "dismissed"] as const) {
      const { container, unmount } = renderChip({ ...open, status })
      expect(screen.queryByRole("button")).toBeNull()
      expect(container.textContent).toBe("")
      unmount()
    }
  })

  it("leaves the offer open when the draft could not be made", async () => {
    mocks.synthesize.mockResolvedValue({ err: new Error("boom") })
    renderChip()
    fireEvent.click(button(/Save as workflow/))
    flush()
    await vi.waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.setStatus).not.toHaveBeenCalled()
    expect(button(/Save as workflow/)).not.toBeDisabled()
  })
})
