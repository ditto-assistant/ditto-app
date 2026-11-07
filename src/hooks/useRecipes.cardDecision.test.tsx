import { render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => api.fetch(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

import { useRecordChatCardDecision } from "./useRecipes"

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
