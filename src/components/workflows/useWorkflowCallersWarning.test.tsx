/// <reference lib="dom" />
import { cleanup, renderHook } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ callers: vi.fn() }))
vi.mock("@/api/recipes", () => ({ getRecipeCallers: mocks.callers }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT:
    () =>
    (text: string, vars: Record<string, unknown> = {}) =>
      text.replace(/{{(\w+)}}/g, (_, key: string) => String(vars[key])),
}))

import { DittoHTTPError } from "@/types/errors"
import { useWorkflowCallersWarning } from "./useWorkflowCallersWarning"

const named = (...names: string[]) => ({
  ok: { callers: names.map((name, i) => ({ id: `r${i}`, name })) },
})
const unchecked = "Ditto couldn't check whether other workflows run it."

// DITTO-5186: a workflow another one runs was deleted without a word about it.
describe("useWorkflowCallersWarning", () => {
  beforeEach(() => mocks.callers.mockReset())
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it("names the workflows that fail without this one", async () => {
    const { result: check } = renderHook(() => useWorkflowCallersWarning())
    mocks.callers.mockResolvedValueOnce(named())
    expect(await check("r")).toBe("")
    expect(mocks.callers).toHaveBeenCalledWith("u1", "r")
    mocks.callers.mockResolvedValueOnce(named("Parent"))
    expect(await check("r")).toBe(
      '"Parent" runs it as a step and will fail without it.'
    )
    mocks.callers.mockResolvedValueOnce(named("A", ""))
    expect(await check("r")).toBe(
      'These workflows run it as a step and will fail without it: "A", "Untitled".'
    )
    mocks.callers.mockResolvedValueOnce(named("A", "B", "C", "D", "E"))
    expect(await check("r")).toBe(
      'These workflows run it as a step and will fail without it: "A", "B", "C" and 2 more.'
    )
  })

  it("says so when it couldn't check, and doesn't wait forever", async () => {
    vi.useFakeTimers()
    const { result: check } = renderHook(() => useWorkflowCallersWarning())
    mocks.callers.mockResolvedValueOnce({ err: new Error("nope") })
    expect(await check("r")).toBe(unchecked)
    mocks.callers.mockReturnValueOnce(new Promise(() => {}))
    const slow = check("r")
    await vi.advanceTimersByTimeAsync(4000)
    expect(await slow).toBe(unchecked)
  })

  it("has nothing to warn about when it was deleted elsewhere (DITTO-5435)", async () => {
    const { result: check } = renderHook(() => useWorkflowCallersWarning())
    mocks.callers.mockResolvedValueOnce({ err: new DittoHTTPError(404, "no") })
    expect(await check("r")).toBe("")
  })

  it("asks about the workflow pressed last when two are checked at once", async () => {
    let answer!: (value: unknown) => void
    mocks.callers.mockReturnValueOnce(new Promise((r) => (answer = r)))
    const { result: check } = renderHook(() => useWorkflowCallersWarning())
    const first = check("a")
    mocks.callers.mockResolvedValueOnce(named("Parent of B"))
    const second = check("b")
    answer(named("Parent of A"))
    expect(await first).toBeNull()
    expect(await second).toBe(
      '"Parent of B" runs it as a step and will fail without it.'
    )
  })

  it("asks nothing for a second press, or after the page is gone", async () => {
    let answer!: (value: unknown) => void
    mocks.callers.mockReturnValueOnce(new Promise((r) => (answer = r)))
    const { result: check, cleanup: leave } = renderHook(() =>
      useWorkflowCallersWarning()
    )
    const first = check("r")
    expect(await check("r")).toBeNull()
    leave()
    answer(named("Parent"))
    expect(await first).toBeNull()
  })
})
