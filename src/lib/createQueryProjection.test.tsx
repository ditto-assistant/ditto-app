/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createMemo, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { createQueryProjection } from "./createQueryProjection"
import { queryData } from "./queryData"

let client: QueryClient | undefined

afterEach(() => {
  cleanup()
  client?.clear()
  client = undefined
})

describe("createQueryProjection", () => {
  it("detaches live Solid Query projection proxies and updates on in-place refetch", async () => {
    let fetchCount = 0
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    let projected!: () => { enabled: boolean; models: string[] } | undefined
    let refetchQuery!: () => Promise<unknown>
    let rawData!: () => { enabled: boolean; models: string[] } | undefined
    let serialized!: () => string

    render(() => (
      <QueryClientProvider client={client!}>
        {(() => {
          const query = useQuery(() => ({
            queryKey: ["projection-detach-test"],
            queryFn: async () => {
              fetchCount += 1
              return fetchCount === 1
                ? { enabled: true, models: ["claude-sonnet"] }
                : { enabled: false, models: ["claude-opus"] }
            },
          }))
          refetchQuery = () => query.refetch()
          rawData = () => queryData(query)
          projected = createQueryProjection(() => queryData(query))
          serialized = createMemo(() => JSON.stringify(projected()))
          return null
        })()}
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(projected()).toEqual({ enabled: true, models: ["claude-sonnet"] })
    )
    const first = projected()
    expect(first).not.toBe(rawData())

    await refetchQuery()
    await waitFor(() =>
      expect(serialized()).toBe(
        JSON.stringify({ enabled: false, models: ["claude-opus"] })
      )
    )
    flush()
    // The earlier snapshot must not have been mutated in place by reconciliation.
    expect(first).toEqual({ enabled: true, models: ["claude-sonnet"] })
    expect(projected()).toEqual({ enabled: false, models: ["claude-opus"] })
    expect(projected()).not.toBe(rawData())
  })

  it("does not form a feedback cycle when projected data feeds another query's options", async () => {
    let sourceFetches = 0
    let dependentFetches = 0
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    let dependentSucceeded!: () => boolean

    render(() => (
      <QueryClientProvider client={client!}>
        {(() => {
          const sourceQuery = useQuery(() => ({
            queryKey: ["projection-source"],
            queryFn: async () => {
              sourceFetches += 1
              return { enabled: true }
            },
            staleTime: 0,
          }))
          const projected = createQueryProjection(() => queryData(sourceQuery))
          const dependentQuery = useQuery(() => ({
            queryKey: ["projection-dependent", projected()?.enabled ?? false],
            queryFn: async () => {
              dependentFetches += 1
              return { ok: true }
            },
            enabled: projected()?.enabled === true,
          }))
          dependentSucceeded = () => dependentQuery.isSuccess
          return null
        })()}
      </QueryClientProvider>
    ))

    await waitFor(() => expect(dependentSucceeded()).toBe(true))
    expect(sourceFetches).toBe(1)
    expect(dependentFetches).toBe(1)
  })
})
