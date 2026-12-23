import { render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => api.fetch(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

import {
  useDecideWorkflowAuthoring,
  useRecordChatCardDecision,
} from "./useRecipes"

describe("append-only card decisions", () => {
  it("keeps the winning server decision and rejects a stale opposing choice", async () => {
    api.fetch.mockResolvedValueOnce({ ok: { status: "applying" } })
    const client = new QueryClient()
    let record!: ReturnType<typeof useRecordChatCardDecision>
    const Harness = () => {
      record = useRecordChatCardDecision()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))

    await expect(
      record("workflow-authoring:operation", { status: "dismissed" }, true)
    ).rejects.toThrow("Workflow decision changed")
    expect(
      client.getQueryData([
        "chat-card-status",
        "u1",
        "workflow-authoring:operation",
      ])
    ).toEqual({ status: "applying" })
  })
})

describe("transactional authoring decisions", () => {
  beforeEach(() => api.fetch.mockReset())

  const harness = (client: QueryClient) => {
    let decide!: ReturnType<typeof useDecideWorkflowAuthoring>
    const Harness = () => {
      decide = useDecideWorkflowAuthoring()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    return (...args: Parameters<typeof decide>) => decide(...args)
  }

  it("cancels a stale status read before caching the committed receipt", async () => {
    const client = new QueryClient()
    const key = ["chat-card-status", "u1", "workflow-authoring:operation"]
    let resolveRead!: (value: unknown) => void
    const read = new Promise((resolve) => {
      resolveRead = resolve
    })
    const inFlight = client
      .fetchQuery({ queryKey: key, queryFn: () => read })
      .catch(() => undefined)
    api.fetch.mockResolvedValueOnce({
      ok: { status: "applied", accepted: true, recipeId: "saved" },
    })
    const decide = harness(client)
    await decide("operation", { choice: "apply" })
    resolveRead({ status: "pending" })
    await inFlight
    expect(client.getQueryData(key)).toEqual({
      status: "applied",
      accepted: true,
      recipeId: "saved",
    })
    expect(api.fetch.mock.calls[0][0]).toBe(
      "/api/v2/users/u1/workflow-authoring/operation/decision"
    )
    expect(api.fetch).toHaveBeenCalledOnce()
  })

  it("adopts a competing winner instead of caching the requested dismissal", async () => {
    const client = new QueryClient()
    api.fetch.mockResolvedValueOnce({
      ok: { status: "applying", accepted: false },
    })
    const result = await harness(client)("operation", { choice: "dismiss" })
    expect(result).toEqual({ status: "applying", accepted: false })
    expect(
      client.getQueryData([
        "chat-card-status",
        "u1",
        "workflow-authoring:operation",
      ])
    ).toEqual({ status: "applying", accepted: false })
  })

  it("reconciles an empty success response before reporting a recoverable error", async () => {
    const client = new QueryClient()
    const queryKey = ["chat-card-status", "u1", "workflow-authoring:operation"]
    client.setQueryData(queryKey, { status: "pending" })
    const cancel = vi.spyOn(client, "cancelQueries")
    const cache = vi.spyOn(client, "setQueryData")
    let finishReconciliation!: () => void
    const invalidated = new Promise<void>((resolve) => {
      finishReconciliation = resolve
    })
    const invalidate = vi
      .spyOn(client, "invalidateQueries")
      .mockReturnValueOnce(invalidated)
    api.fetch.mockResolvedValueOnce({ ok: undefined })
    const decide = harness(client)
    let settled = false
    const failure = decide("operation", { choice: "apply" }).catch((error) => {
      settled = true
      return error
    })

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey, exact: true })
    )
    expect(cancel).toHaveBeenCalledWith({ queryKey, exact: true })
    expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(
      invalidate.mock.invocationCallOrder[0]
    )
    expect(settled).toBe(false)
    expect(cache).not.toHaveBeenCalled()
    finishReconciliation()

    const error = await failure
    expect(error).toMatchObject({
      name: "DittoHTTPError",
      status: 503,
      message:
        "Could not confirm this workflow's status. Check it and try again.",
      payload: { action: "retry", retryable: true },
    })
    expect(client.getQueryData(queryKey)).toEqual({ status: "pending" })
    expect(cache).not.toHaveBeenCalled()
  })
})
