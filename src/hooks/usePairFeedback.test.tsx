import { flush } from "solid-js"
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
  applyFeedback: vi.fn(),
}))

vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({}),
  useMutation: (factory: () => { mutationFn: (value: unknown) => unknown }) => {
    const options = factory()
    return { mutate: (value?: unknown) => options.mutationFn(value) }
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

vi.mock("@/lib/pairFeedbackCache", () => ({
  applyPairFeedback: mocks.applyFeedback,
}))

import { usePairFeedback } from "./usePairFeedback"

describe("usePairFeedback graph scope", () => {
  beforeEach(() => {
    mocks.submit.mockReset().mockResolvedValue({
      ok: { success: true, pairId: "pair-1", feedbackType: "like" },
    })
    mocks.remove.mockReset().mockResolvedValue({
      ok: { success: true, pairId: "pair-1" },
    })
    mocks.applyFeedback.mockReset()
    Object.assign(mocks.activeGraph, {
      alias: "company-a",
      kgID: "app_company-a_owner",
      status: "resolved",
      ready: true,
    })
  })

  afterEach(cleanup)

  it("pins delayed feedback mutations to the source message canonical graph", async () => {
    let feedback!: ReturnType<typeof usePairFeedback>
    const Harness = () => {
      feedback = usePairFeedback({
        pairId: "pair-1",
        kgID: "app_company-a_owner",
      })
      return null
    }
    render(() => <Harness />)

    await feedback.submitFeedback("like")
    flush()
    expect(mocks.submit).toHaveBeenLastCalledWith({
      pairId: "pair-1",
      kgId: "app_company-a_owner",
      feedbackType: "like",
      comment: undefined,
    })
    expect(mocks.applyFeedback).toHaveBeenLastCalledWith(
      expect.anything(),
      "member-1",
      "pair-1",
      { type: "like", comment: undefined }
    )

    Object.assign(mocks.activeGraph, {
      alias: "main",
      kgID: "",
      status: "main",
    })
    await feedback.removeFeedback()
    flush()
    expect(mocks.remove).toHaveBeenLastCalledWith({
      pairId: "pair-1",
      kgId: "app_company-a_owner",
    })
    expect(mocks.applyFeedback).toHaveBeenLastCalledWith(
      expect.anything(),
      "member-1",
      "pair-1",
      null
    )
  })

  it("fails closed when a legacy message has no immutable scope", async () => {
    let feedback!: ReturnType<typeof usePairFeedback>
    const Harness = () => {
      feedback = usePairFeedback({ pairId: "legacy-pair" })
      return null
    }
    render(() => <Harness />)

    flush()
    expect(await feedback.submitFeedback("like")).toBe(false)
    flush()
    expect(mocks.submit).not.toHaveBeenCalled()
  })
})
