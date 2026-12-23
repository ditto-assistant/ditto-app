import { flush } from "solid-js"
import { createRoot, createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  uid: "user-1",
  kg: "kg-1",
  queries: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg,
  useActiveGraphState: () => () => undefined,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => mocks.queries.shift(),
}))

import type { AgentJobListResponse } from "@/api/agentJobs"
import { queryClient } from "@/lib/queryClient"
import { useRunningJobCount } from "./useAgentJobs"

function queryState() {
  const [pending, setPending] = createSignal(false)
  const [revision, setRevision] = createSignal(1)
  return {
    query: {
      get isPending() {
        return pending()
      },
      get dataUpdatedAt() {
        return revision()
      },
      get data(): never {
        throw new Error(
          "shell count must not read the suspending data resource"
        )
      },
    },
    setPending,
    setRevision,
  }
}

function setTotal(status: "running" | "pending", total: number) {
  queryClient.setQueryData<AgentJobListResponse>(
    ["agent-jobs", status, mocks.kg, mocks.uid],
    { jobs: [], total }
  )
}

afterEach(() => {
  queryClient.clear()
  mocks.uid = "user-1"
  mocks.kg = "kg-1"
  mocks.queries = []
})

describe("useRunningJobCount", () => {
  it("tracks cache refreshes without reading query data and retains count only within scope", () => {
    let result!: ReturnType<typeof useRunningJobCount>
    const running = queryState()
    const pending = queryState()
    mocks.queries = [running.query, pending.query]
    setTotal("running", 2)
    setTotal("pending", 1)
    const dispose = createRoot((dispose) => {
      result = useRunningJobCount()
      return dispose
    })
    flush()
    expect(result.count()).toBe(3)
    setTotal("running", 4)
    running.setRevision(2)
    flush()
    expect(result.count()).toBe(5)
    running.setPending(true)
    queryClient.removeQueries({
      queryKey: ["agent-jobs", "running", mocks.kg, mocks.uid],
    })
    flush()
    expect(result.count()).toBe(5)
    mocks.kg = "kg-2"
    pending.setRevision(2)
    flush()
    expect(result.count()).toBe(0)
    dispose()
  })
})
