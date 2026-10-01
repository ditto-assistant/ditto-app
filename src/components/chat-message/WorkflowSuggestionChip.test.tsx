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
import { WorkflowSuggestionChip } from "./WorkflowSuggestionChip"

const mocks = vi.hoisted(() => ({
  setStatus: vi.fn(),
  synthesize: vi.fn(),
  openTarget: vi.fn(),
  notifyError: vi.fn(),
}))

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

beforeEach(() => {
  mocks.setStatus.mockImplementation(
    (_uid: string, _pair: string, status: WorkflowSuggestionAnswer) =>
      echo(status)
  )
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  clearWorkflowSuggestions()
})

describe("WorkflowSuggestionChip", () => {
  it("asks without promising a step count, with one primary and quiet options", () => {
    renderChip()
    expect(
      screen.getByText("Want to do this again later? Save it as a workflow.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/14/)).not.toBeInTheDocument()
    // Save is the one filled action; the others are quiet (no fill, no
    // border).
    expect(button(/Save as workflow/)).toHaveClass("bg-primary")
    for (const name of [/Not now/, /Don't suggest this/]) {
      expect(button(name)).not.toHaveClass("bg-primary")
      expect(button(name)).not.toHaveClass("border")
    }
    // Every action is a 44px target.
    for (const name of [/Save as workflow/, /Not now/, /Don't suggest this/]) {
      expect(button(name)).toHaveClass("min-h-11", "min-w-11")
    }
    // On a phone "Don't suggest this" waits in a small menu, so the row
    // stays on one line.
    expect(button(/Don't suggest this/)).toHaveClass("hidden", "sm:inline-flex")
    expect(button(/More options/)).toHaveClass("sm:hidden")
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
    expect(
      await screen.findByText("Won't suggest this again.")
    ).toBeInTheDocument()
    expect(mocks.setStatus).toHaveBeenCalledWith("user-1", "pair-1", "muted")
    expect(screen.queryByRole("group")).not.toBeInTheDocument()
    expect(workflowSuggestionFor("pair-1")?.status).toBe("muted")
  })

  it("on a phone, Don't suggest this is in the More options menu", async () => {
    renderChip()
    const more = button(/More options/)
    fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(more, { button: 0, pointerType: "mouse" })
    fireEvent.click(more)
    const item = await screen.findByRole("menuitem", {
      name: "Don't suggest this",
    })
    fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
    fireEvent.click(item)
    expect(
      await screen.findByText("Won't suggest this again.")
    ).toBeInTheDocument()
    expect(mocks.setStatus).toHaveBeenCalledWith("user-1", "pair-1", "muted")
  })

  it("renders the status the server recorded, not the one it asked for", async () => {
    // accepted is terminal: a late mute returns accepted unchanged.
    mocks.setStatus.mockImplementation(() => echo("accepted"))
    renderChip()
    fireEvent.click(button(/Don't suggest this/))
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
    await vi.waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0][0]).toBe(err)
    expect(button(/Not now/)).not.toBeDisabled()
    expect(screen.queryByText(/pq: no rows/)).not.toBeInTheDocument()
  })

  it("Save as workflow drafts from this turn, opens the editor, then records accepted", async () => {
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
    await vi.waitFor(() =>
      expect(screen.queryByRole("group")).not.toBeInTheDocument()
    )
    expect(mocks.synthesize).toHaveBeenCalledWith("user-1", {
      sessionId: "main",
      anchorPairId: "pair-1",
    })
    expect(mocks.openTarget).toHaveBeenCalledOnce()
    expect(mocks.openTarget.mock.calls[0][0].draft.draft.name).toBe(
      "Weekly PR digest"
    )
    expect(mocks.setStatus).toHaveBeenCalledWith("user-1", "pair-1", "accepted")
    expect(mocks.openTarget.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.setStatus.mock.invocationCallOrder[0]
    )
  })

  it("leaves the offer open when the draft could not be made", async () => {
    mocks.synthesize.mockResolvedValue({ err: new Error("boom") })
    renderChip()
    fireEvent.click(button(/Save as workflow/))
    await vi.waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.setStatus).not.toHaveBeenCalled()
    expect(button(/Save as workflow/)).not.toBeDisabled()
  })
})
