import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RecipeThreadSynthesisSchema } from "@/api/recipes"
import type { MainSurface } from "@/hooks/useHomeScreen"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import { SaveAsWorkflowButton } from "./SaveAsWorkflowButton"
import { DRAFT_TIMEOUT_MS } from "./useSaveAsWorkflow"

const mocks = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), { error: vi.fn() })
  return {
    synthesize: vi.fn(),
    createRecipe: vi.fn(),
    openTarget: vi.fn(),
    toast,
    notifyError: vi.fn(),
    track: vi.fn(),
  }
})

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/lib/analytics", () => ({ track: mocks.track }))

const [surface, setSurface] = createSignal<MainSurface>("chat")

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useHomeScreen", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useHomeScreen")>()
  return { ...actual, mainSurface: () => surface() }
})

vi.mock("@/api/recipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/recipes")>()
  return {
    ...actual,
    synthesizeRecipeFromThread: mocks.synthesize,
    createRecipe: mocks.createRecipe,
  }
})

vi.mock("@/components/workflows/workflowNavigation", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/workflows/workflowNavigation")
    >()
  return { ...actual, openWorkflowTarget: mocks.openTarget }
})

vi.mock("@/lib/toast", () => ({ toast: mocks.toast }))

vi.mock("@/lib/errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errors")>()
  return { ...actual, notifyError: mocks.notifyError }
})

const draft = {
  ok: RecipeThreadSynthesisSchema.parse({
    name: "Weekly PR digest",
    steps: [{ name: "Gather", kind: "agentic", goal: "Gather PRs" }],
    issues: null,
    source: { sessionId: "main", pairIds: ["pair-1"] },
  }),
}

// A draft that finishes when the test says so.
function pendingDraft() {
  let finish!: () => void
  mocks.synthesize.mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve(draft)
    })
  )
  return () => finish()
}

function renderButton() {
  return render(() => <SaveAsWorkflowButton sessionId="main" pairId="pair-1" />)
}

beforeEach(() => {
  setSurface("chat")
  flush()
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
  mocks.createRecipe.mockResolvedValue({ ok: { id: "draft-recipe-1" } })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("SaveAsWorkflowButton", () => {
  it("is not there with workflow_from_chat off, and is with it on", () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_from_chat: false })
    flush()
    const { container } = renderButton()
    expect(screen.queryByRole("button")).toBeNull()
    expect(container.textContent).toBe("")
    // A rollout turning it on shows it without a remount.
    setTestFlags(WORKFLOW_FLAGS_ON)
    flush()
    expect(
      screen.getByRole("button", { name: "Save as workflow" })
    ).toBeInTheDocument()
  })

  it("says calmly that it is drafting, then opens the editor", async () => {
    const finish = pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    flush()
    const busy = screen.getByRole("button", {
      name: "Drafting…",
    })
    expect(busy).toHaveAttribute("aria-busy", "true")
    expect(busy).toBeDisabled()
    expect(busy.querySelector(".animate-spin")).not.toBeNull()
    expect(mocks.synthesize.mock.calls[0].slice(0, 2)).toEqual([
      "user-1",
      { sessionId: "main", anchorPairId: "pair-1", entry: "details_row" },
    ])
    expect(mocks.track).toHaveBeenCalledWith("workflows", {
      action: "draft_started",
      entry: "details_row",
    })
    finish()
    await vi.waitFor(() => expect(mocks.openTarget).toHaveBeenCalledOnce())
    expect(mocks.openTarget.mock.calls[0][0].draft.draft.name).toBe(
      "Weekly PR digest"
    )
    expect(mocks.toast).not.toHaveBeenCalled()
    // Kept as a draft, with a notification asked for that links to it; the
    // editor continues that draft instead of starting another.
    expect(mocks.createRecipe).toHaveBeenCalledOnce()
    const [uid, spec, opts] = mocks.createRecipe.mock.calls[0]
    expect(uid).toBe("user-1")
    expect(spec.status).toBe("draft")
    expect(opts).toEqual({ notifyDraft: true })
    expect(mocks.openTarget.mock.calls[0][0].draft.draftId).toBe(
      "draft-recipe-1"
    )
    expect(
      await screen.findByRole("button", { name: "Save as workflow" })
    ).not.toBeDisabled()
  })

  it("can be cancelled while it drafts: nothing opens, nothing is said", async () => {
    const finish = pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    expect(
      await screen.findByRole("button", { name: "Save as workflow" })
    ).not.toBeDisabled()
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
    expect(mocks.synthesize.mock.calls[0][2].aborted).toBe(true)
    finish()
    await Promise.resolve()
    expect(mocks.openTarget).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.notifyError).not.toHaveBeenCalled()
    expect(mocks.track).toHaveBeenCalledWith("workflows", {
      action: "draft_failed",
      entry: "details_row",
      reason: "cancelled",
    })
  })

  it("gives up after a minute with a plain message", async () => {
    vi.useFakeTimers()
    pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    flush()
    await vi.advanceTimersByTimeAsync(DRAFT_TIMEOUT_MS - 1)
    expect(screen.getByRole("button", { name: "Drafting…" })).toBeDisabled()
    await vi.advanceTimersByTimeAsync(1)
    expect(
      screen.getByRole("button", { name: "Save as workflow" })
    ).not.toBeDisabled()
    expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(
      "Drafting took too long",
      {
        description:
          "Drafting took too long and was stopped. Nothing was saved. Try again.",
      }
    )
    expect(mocks.openTarget).not.toHaveBeenCalled()
    expect(mocks.track).toHaveBeenCalledWith("workflows", {
      action: "draft_failed",
      entry: "details_row",
      reason: "timeout",
    })
  })

  it("does not pull the person away after they moved on; a toast offers Open", async () => {
    const finish = pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    flush()
    setSurface("files")
    flush()
    finish()
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    expect(mocks.openTarget).not.toHaveBeenCalled()
    const [title, options] = mocks.toast.mock.calls[0]
    expect(title).toBe("Your workflow draft is ready")
    // True because it was saved as a draft workflow first.
    expect(options.description).toBe(
      "Your draft is kept. It won't run until you create it."
    )
    expect(mocks.createRecipe).toHaveBeenCalledOnce()
    expect(mocks.createRecipe.mock.calls[0][1]).toMatchObject({
      name: "Weekly PR digest",
      status: "draft",
      source: { sessionId: "main", pairIds: ["pair-1"] },
    })
    expect(options.action.label).toBe("Open")
    options.action.onClick()
    expect(mocks.openTarget).toHaveBeenCalledOnce()
    const pending = mocks.openTarget.mock.calls[0][0].draft
    expect(pending.draft.name).toBe("Weekly PR digest")
    // The editor continues the kept draft instead of saving a second one.
    expect(pending.draftId).toBe("draft-recipe-1")
  })

  it("does not pull the person away when they leave while the draft is being kept", async () => {
    // Still in the chat when the draft arrives, gone by the time it is saved.
    let kept!: (value: unknown) => void
    mocks.createRecipe.mockReturnValue(
      new Promise((resolve) => {
        kept = resolve
      })
    )
    const finish = pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    flush()
    finish()
    await vi.waitFor(() => expect(mocks.createRecipe).toHaveBeenCalledOnce())
    setSurface("files")
    flush()
    kept({ ok: { id: "draft-recipe-1" } })
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    expect(mocks.openTarget).not.toHaveBeenCalled()
  })

  it("doesn't claim the draft is kept when keeping it failed", async () => {
    mocks.createRecipe.mockResolvedValue({ err: new Error("offline") })
    const finish = pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    flush()
    setSurface("files")
    flush()
    finish()
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    const [, options] = mocks.toast.mock.calls[0]
    expect(options.description).toBe("It won't run until you create it.")
    options.action.onClick()
    expect(mocks.openTarget.mock.calls[0][0].draft.draftId).toBeUndefined()
  })

  it("offers the toast too when the chat itself was left (the turn unmounted)", async () => {
    const finish = pendingDraft()
    const { unmount } = renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    flush()
    unmount()
    finish()
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    expect(mocks.openTarget).not.toHaveBeenCalled()
  })
})
