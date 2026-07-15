/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  type InfiniteData,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJobEvent, AgentJobEventsResponse } from "@/api/agentJobs"

const mocks = vi.hoisted(() => ({
  listAgentJobEvents: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))

vi.mock("@/api/agentJobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/agentJobs")>()
  return { ...actual, listAgentJobEvents: mocks.listAgentJobEvents }
})

import { agentJobEventsQueryKey, useAgentJobEvents } from "./useAgentJobs"

const jobID = "completed-docx-job"
const kgID = "app_feedback-triager-51e1d2_company-owner"

function makeEvent(id: number): AgentJobEvent {
  return {
    id,
    jobId: jobID,
    eventType:
      id === 1
        ? "docx_design_completed"
        : id === 2
          ? "docx_artifact_published"
          : "status_change",
    payload: id === 3 ? { status: "completed" } : { sequence: id },
    createdAt: `2026-07-21T01:${String(id).padStart(2, "0")}:00Z`,
  }
}

const completedEvents = [makeEvent(1), makeEvent(2), makeEvent(3)]
let queryClient: QueryClient

function newQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
    },
  })
}

function renderEvents(client: QueryClient, scope = kgID) {
  let hook!: ReturnType<typeof useAgentJobEvents>
  const Harness = () => {
    hook = useAgentJobEvents(
      () => jobID,
      () => scope,
      () => false
    )
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  return hook
}

beforeEach(() => {
  queryClient = newQueryClient()
  mocks.listAgentJobEvents.mockReset()
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("completed DOCX activity reload", () => {
  it("reconciles a partial persisted history to all authoritative rows after a full reload", async () => {
    const key = agentJobEventsQueryKey(jobID, kgID, "actor")
    queryClient.setQueryData<InfiniteData<AgentJobEventsResponse, number>>(
      key,
      {
        // Mirrors the observed defect: publish + completion survived persistence,
        // while the authoritative design event was absent after reload.
        pages: [{ events: completedEvents.slice(1) }],
        pageParams: [0],
      }
    )
    mocks.listAgentJobEvents.mockResolvedValue({ events: completedEvents })

    const result = renderEvents(queryClient)

    await waitFor(() => expect(result.events()).toEqual(completedEvents))
    expect(mocks.listAgentJobEvents).toHaveBeenCalledWith(
      "actor",
      jobID,
      0,
      kgID
    )
    expect(queryClient.getQueryData(key)).toEqual({
      pages: [{ events: completedEvents }],
      pageParams: [0],
    })
  })

  it("keeps every completed event across the 100-row cursor boundary and remount", async () => {
    const events = Array.from({ length: 102 }, (_, index) =>
      makeEvent(index + 1)
    )
    mocks.listAgentJobEvents.mockImplementation(
      async (_userID: string, _job: string, since: number, scope: string) => {
        expect(scope).toBe(kgID)
        return {
          events: events.filter((event) => event.id > since).slice(0, 100),
        }
      }
    )

    const firstMount = renderEvents(queryClient)
    await waitFor(() => expect(firstMount.events()).toEqual(events))
    expect(mocks.listAgentJobEvents).toHaveBeenCalledWith(
      "actor",
      jobID,
      100,
      kgID
    )

    const key = agentJobEventsQueryKey(jobID, kgID, "actor")
    const persisted =
      queryClient.getQueryData<InfiniteData<AgentJobEventsResponse, number>>(
        key
      )
    expect(persisted?.pages.map((page) => page.events.length)).toEqual([100, 2])
    cleanup()

    // IndexedDB persistence restores this one InfiniteData value. A fresh app
    // mount must expose all pages immediately and keep them after reconciliation.
    const reloadedClient = newQueryClient()
    reloadedClient.setQueryData(key, persisted)
    const reloaded = renderEvents(reloadedClient)
    await waitFor(() => expect(reloaded.events()).toEqual(events))
    expect(
      reloadedClient.getQueryData<InfiniteData<AgentJobEventsResponse, number>>(
        key
      )?.pages
    ).toHaveLength(2)
    reloadedClient.clear()
  })
})
