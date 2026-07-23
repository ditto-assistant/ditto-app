import { cleanup, render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  activeGraph: {
    alias: "company-a",
    kgID: "app_company-a_owner",
    status: "resolved",
    label: "Company A",
    canWrite: true,
    ready: true,
  },
  submit: vi.fn(),
  remove: vi.fn(),
  invalidate: vi.fn(),
}))

vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useMutation: (factory: () => { mutationFn: (value: unknown) => unknown }) => {
    const options = factory()
    return { mutateAsync: (value?: unknown) => options.mutationFn(value) }
  },
}))

vi.mock("@/api/pairFeedback", () => ({
  submitPairFeedback: mocks.submit,
  deletePairFeedback: mocks.remove,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "member-1" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.activeGraph,
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

import { usePairFeedback } from "./usePairFeedback"

describe("usePairFeedback graph scope", () => {
  beforeEach(() => {
    mocks.submit.mockReset().mockResolvedValue({
      ok: { success: true, pairId: "pair-1", feedbackType: "like" },
    })
    mocks.remove.mockReset().mockResolvedValue({
      ok: { success: true, pairId: "pair-1" },
    })
    mocks.invalidate.mockReset()
    Object.assign(mocks.activeGraph, {
      alias: "company-a",
      kgID: "app_company-a_owner",
      status: "resolved",
      ready: true,
    })
  })

  afterEach(cleanup)

  it("pins each feedback mutation to the currently resolved canonical graph", async () => {
    let feedback!: ReturnType<typeof usePairFeedback>
    const Harness = () => {
      feedback = usePairFeedback({ pairId: "pair-1" })
      return null
    }
    render(() => <Harness />)

    await feedback.submitFeedback("like")
    expect(mocks.submit).toHaveBeenLastCalledWith({
      pairId: "pair-1",
      kgId: "app_company-a_owner",
      feedbackType: "like",
      comment: undefined,
    })

    Object.assign(mocks.activeGraph, {
      alias: "main",
      kgID: "",
      status: "main",
    })
    await feedback.removeFeedback()
    expect(mocks.remove).toHaveBeenLastCalledWith({
      pairId: "pair-1",
      kgId: "",
    })
  })
})
