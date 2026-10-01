/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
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
afterEach(cleanup)

describe("useWorkflowRehearsal", () => {
  it("is idle until asked, then follows the try until it settles", async () => {
    state.poll
      .mockResolvedValueOnce({ id: "r1", status: "running" })
      .mockResolvedValue({ id: "r1", status: "passed", summary: "Found all 4" })
    renderProbe()
    expect(out()).toBe("idle|")
    expect(state.start).not.toHaveBeenCalled()
    hook.start({ spec }, "key-1")
    expect(hook.triedKey()).toBe("key-1")
    await waitFor(() => expect(out()).toBe("trying|"))
    const [url, , options] = state.start.mock.calls[0] as [
      string,
      unknown,
      { method: string; body: { spec: unknown } },
    ]
    expect(url).toBe("/api/v2/users/u1/recipes/rehearse")
    expect(options.method).toBe("POST")
    expect(options.body.spec).toEqual(spec)
    await waitFor(() => expect(out()).toBe("done|Found all 4"), {
      timeout: 4_000,
    })
    expect(state.poll.mock.calls[0][0]).toBe(
      "/api/v2/users/u1/recipe-rehearsals/r1"
    )
    const calls = state.poll.mock.calls.length
    await new Promise((resolve) => setTimeout(resolve, 1_800))
    // Settled: no more polling.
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
    await waitFor(() => expect(out()).toBe("unavailable|"))
    // And stays so: a later try isn't attempted.
    hook.start({ spec }, "key-2")
    expect(state.start).toHaveBeenCalledTimes(1)
  })

  it("reports a try it couldn't start or follow as an error, not a result", async () => {
    state.start.mockResolvedValue({ err: new DittoHTTPError(429, "busy") })
    renderProbe()
    hook.start({ spec }, "key-1")
    await waitFor(() => expect(out()).toBe("error|"))
  })
})
