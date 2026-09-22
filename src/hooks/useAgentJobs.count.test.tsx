import { createRoot, createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  uid: "user-1",
  kg: "kg-1",
  queries: [] as Array<Record<string, unknown>>,
  queryOptions: [] as Array<Record<string, unknown>>,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg,
  useActiveGraphState: () => () => undefined,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: Record<string, unknown>) => {
    mocks.queryOptions.push(options)
    return mocks.queries.shift()
  },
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
  mocks.queryOptions = []
})

describe("useRunningJobCount", () => {
  it("polls badge queries only while the Tasks surface is visible", () => {
    createRoot((dispose) => {
      const [tasksVisible, setTasksVisible] = createSignal(false)
      mocks.queries = [queryState().query, queryState().query]
      useRunningJobCount(tasksVisible)

      const intervals = () =>
        mocks.queryOptions.map((options) => options.refetchInterval)
      expect(intervals()).toEqual([false, false])
      expect(
        mocks.queryOptions.every((options) => !options.refetchOnWindowFocus)
      ).toBe(true)
      expect(
        mocks.queryOptions.every((options) => !options.refetchOnMount)
      ).toBe(true)
      setTasksVisible(true)
      expect(
        intervals().every(
          (interval) => typeof interval === "function" && Number(interval()) > 0
        )
      ).toBe(true)
      expect(
        mocks.queryOptions.every((options) => options.refetchOnWindowFocus)
      ).toBe(true)
      expect(
        mocks.queryOptions.every((options) => options.refetchOnMount)
      ).toBe(true)
      setTasksVisible(false)
      expect(intervals()).toEqual([false, false])
      expect(
        mocks.queryOptions.every((options) => !options.refetchOnWindowFocus)
      ).toBe(true)
      expect(
        mocks.queryOptions.every((options) => !options.refetchOnMount)
      ).toBe(true)
      dispose()
    })
  })

  it("tracks cache refreshes without reading query data and retains count only within scope", () => {
    createRoot((dispose) => {
      const running = queryState()
      const pending = queryState()
      mocks.queries = [running.query, pending.query]
      setTotal("running", 2)
      setTotal("pending", 1)

      const result = useRunningJobCount()
      expect(result.count()).toBe(3)

      setTotal("running", 4)
      running.setRevision(2)
      expect(result.count()).toBe(5)

      running.setPending(true)
      queryClient.removeQueries({
        queryKey: ["agent-jobs", "running", mocks.kg, mocks.uid],
      })
      expect(result.count()).toBe(5)

      mocks.kg = "kg-2"
      pending.setRevision(2)
      expect(result.count()).toBe(0)
      dispose()
    })
  })
})
