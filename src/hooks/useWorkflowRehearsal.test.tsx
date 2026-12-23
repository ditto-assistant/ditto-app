import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  REHEARSAL_TIMEOUT_MS,
  useWorkflowRehearsal,
  type WorkflowRehearsal,
} from "./useWorkflowRehearsal"

const state = vi.hoisted(() => ({
  start: vi.fn(),
  poll: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => state.start(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) => state.poll(...args),
}))

let hook: WorkflowRehearsal
function Probe() {
  hook = useWorkflowRehearsal()
  return (
    <p data-testid="out">
      {hook.phase()}|{hook.result()?.summary ?? ""}
    </p>
  )
}
function renderProbe() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ))
}
const out = () => screen.getByTestId("out").textContent
const spec = { name: "x", steps: [{ name: "a", kind: "agentic" as const }] }

beforeEach(() => {
  state.start.mockReset().mockResolvedValue({ ok: { rehearsalId: "r1" } })
  state.poll.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("useWorkflowRehearsal", () => {
  it("is idle until asked, then follows the try until it settles", async () => {
    state.poll
      .mockResolvedValueOnce({ id: "r1", status: "running" })
      .mockResolvedValue({ id: "r1", status: "passed", summary: "Found all 4" })
    renderProbe()
    flush()
    expect(out()).toBe("idle|")
    flush()
    expect(state.start).not.toHaveBeenCalled()
    hook.start({ spec }, "key-1")
    flush()
    flush()
    expect(hook.triedKey()).toBe("key-1")
    await waitFor(() => expect(out()).toBe("trying|"))
    const [url, , options] = state.start.mock.calls[0] as [
      string,
      unknown,
      { method: string; body: { spec: unknown; initiatedBy: string } },
    ]
    flush()
    expect(url).toBe("/api/v2/users/u1/recipes/rehearse")
    flush()
    expect(options.method).toBe("POST")
    flush()
    expect(options.body.spec).toEqual(spec)
    // The backend refuses a try that doesn't say the person asked for it.
    flush()
    expect(options.body.initiatedBy).toBe("user")
    await waitFor(() => expect(out()).toBe("done|Found all 4"), {
      timeout: 4_000,
    })
    flush()
    expect(state.poll.mock.calls[0][0]).toBe(
      "/api/v2/users/u1/recipe-rehearsals/r1"
    )
    const calls = state.poll.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 1_800))
    // Settled: no more polling.
    flush()
    expect(state.poll.mock.calls.length).toBe(calls)
  })

  it("goes quiet when trying is switched off", async () => {
    state.start.mockResolvedValue({
      err: new DittoHTTPError(404, "off", {
        payload: { code: "workflow_rehearsal_unavailable" },
      }),
    })
    renderProbe()
    hook.start({ spec }, "key-1")
    flush()
    await waitFor(() => expect(out()).toBe("unavailable|"))
    // And stays so: a later try isn't attempted.
    hook.start({ spec }, "key-2")
    flush()
    flush()
    expect(state.start).toHaveBeenCalledTimes(1)
  })

  it("reports a try it couldn't start or follow as an error, not a result", async () => {
    state.start.mockResolvedValue({ err: new DittoHTTPError(500, "oops") })
    renderProbe()
    hook.start({ spec }, "key-1")
    flush()
    await waitFor(() => expect(out()).toBe("error|"))
  })

  it("tells the daily limit and two-already-running apart, and can try again later", async () => {
    state.start.mockResolvedValueOnce({
      err: new DittoHTTPError(429, "limit", {
        payload: { code: "workflow_rehearsal_daily_limit" },
      }),
    })
    renderProbe()
    hook.start({ spec }, "key-1")
    flush()
    await waitFor(() => expect(out()).toBe("limit|"))
    state.start.mockResolvedValueOnce({
      err: new DittoHTTPError(429, "busy", {
        payload: { code: "workflow_rehearsal_busy" },
      }),
    })
    hook.start({ spec }, "key-1")
    flush()
    await waitFor(() => expect(out()).toBe("busy|"))
    // Neither is "switched off": a later tap still reaches the backend.
    state.poll.mockResolvedValue({ id: "r1", status: "passed", summary: "ok" })
    hook.start({ spec }, "key-1")
    flush()
    await waitFor(() => expect(out()).toBe("done|ok"), { timeout: 4_000 })
    flush()
    expect(state.start).toHaveBeenCalledTimes(3)
  })

  it("Cancel stops asking about the try and goes back to idle", async () => {
    state.poll.mockResolvedValue({ id: "r1", status: "running" })
    renderProbe()
    hook.start({ spec }, "key-1")
    flush()
    await waitFor(() => expect(state.poll).toHaveBeenCalled(), {
      timeout: 4_000,
    })
    hook.cancel()
    flush()
    await waitFor(() => expect(out()).toBe("idle|"))
    flush()
    expect(hook.triedKey()).toBeNull()
    const polls = state.poll.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 1_800))
    flush()
    expect(state.poll.mock.calls.length).toBe(polls)
    flush()
    expect(out()).toBe("idle|")
  })

  it("Cancel during the start request ends the wait at once, and its late answer is ignored", async () => {
    let answer: (value: unknown) => void = () => {}
    state.start.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    renderProbe()
    hook.start({ spec }, "key-1")
    flush()
    await waitFor(() => expect(out()).toBe("trying|"))
    hook.cancel()
    flush()
    await waitFor(() => expect(out()).toBe("idle|"))
    answer({ ok: { rehearsalId: "late" } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    flush()
    expect(out()).toBe("idle|")
    flush()
    expect(state.poll).not.toHaveBeenCalled()
  })

  it("stops waiting after two minutes, with a state of its own", async () => {
    vi.useFakeTimers()
    state.poll.mockResolvedValue({ id: "r1", status: "running" })
    renderProbe()
    hook.start({ spec }, "key-1")
    flush()
    await vi.advanceTimersByTimeAsync(REHEARSAL_TIMEOUT_MS - 1_000)
    flush()
    expect(out()).toBe("trying|")
    await vi.advanceTimersByTimeAsync(1_000)
    flush()
    expect(out()).toBe("timeout|")
    // It stopped asking.
    const polls = state.poll.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    flush()
    expect(state.poll.mock.calls.length).toBe(polls)
    // A try that settles in time is never timed out afterwards.
    state.poll.mockResolvedValue({ id: "r1", status: "passed", summary: "ok" })
    hook.start({ spec }, "key-2")
    flush()
    await vi.advanceTimersByTimeAsync(5_000)
    flush()
    expect(out()).toBe("done|ok")
    await vi.advanceTimersByTimeAsync(REHEARSAL_TIMEOUT_MS)
    flush()
    expect(out()).toBe("done|ok")
  })
})
