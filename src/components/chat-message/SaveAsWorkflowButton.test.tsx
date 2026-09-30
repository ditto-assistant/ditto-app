import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RecipeThreadSynthesisSchema } from "@/api/recipes"
import type { MainSurface } from "@/hooks/useHomeScreen"
import { SaveAsWorkflowButton } from "./SaveAsWorkflowButton"

const mocks = vi.hoisted(() => ({
  synthesize: vi.fn(),
  openTarget: vi.fn(),
  toast: vi.fn(),
  notifyError: vi.fn(),
}))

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
  return { ...actual, synthesizeRecipeFromThread: mocks.synthesize }
})

vi.mock("@/components/workflows/workflowNavigation", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/workflows/workflowNavigation")
    >()
  return { ...actual, openWorkflowTarget: mocks.openTarget }
})

vi.mock("sonner-solid", () => ({ toast: mocks.toast }))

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

beforeEach(() => setSurface("chat"))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("SaveAsWorkflowButton", () => {
  it("says calmly that it is drafting, then opens the editor", async () => {
    const finish = pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    const busy = screen.getByRole("button", {
      name: "Drafting your workflow…",
    })
    expect(busy).toHaveAttribute("aria-busy", "true")
    expect(busy).toBeDisabled()
    expect(busy.querySelector(".animate-spin")).not.toBeNull()
    finish()
    await vi.waitFor(() => expect(mocks.openTarget).toHaveBeenCalledOnce())
    expect(mocks.openTarget.mock.calls[0][0].draft.draft.name).toBe(
      "Weekly PR digest"
    )
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(
      await screen.findByRole("button", { name: "Save as workflow" })
    ).not.toBeDisabled()
  })

  it("does not pull the person away after they moved on; a toast offers Open", async () => {
    const finish = pendingDraft()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    setSurface("files")
    finish()
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    expect(mocks.openTarget).not.toHaveBeenCalled()
    const [title, options] = mocks.toast.mock.calls[0]
    expect(title).toBe("Your workflow draft is ready")
    expect(options.action.label).toBe("Open")
    options.action.onClick()
    expect(mocks.openTarget).toHaveBeenCalledOnce()
    expect(mocks.openTarget.mock.calls[0][0].draft.draft.name).toBe(
      "Weekly PR digest"
    )
  })

  it("offers the toast too when the chat itself was left (the turn unmounted)", async () => {
    const finish = pendingDraft()
    const { unmount } = renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Save as workflow" }))
    unmount()
    finish()
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledOnce())
    expect(mocks.openTarget).not.toHaveBeenCalled()
  })
})
