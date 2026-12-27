/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJobEvent } from "@/api/agentJobs"

const mocks = vi.hoisted(() => ({ listAgentJobEvents: vi.fn() }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "actor" }) }),
}))

vi.mock("@/api/agentJobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/agentJobs")>()
  return { ...actual, listAgentJobEvents: mocks.listAgentJobEvents }
})

import { agentJobEventsQueryKey, useAgentJobEvents } from "./useAgentJobs"

const makeEvent = (id: number): AgentJobEvent => ({
  id,
  jobId: "job",
  eventType: "agent_observation",
  payload: {},
  createdAt: "2026-12-24T00:00:00Z",
})

let queryClient: QueryClient
let stored: AgentJobEvent[]

const requestedCursors = () =>
  mocks.listAgentJobEvents.mock.calls.map((call) => call[2])
const poll = () =>
  queryClient.refetchQueries({
    queryKey: agentJobEventsQueryKey("job", "", "actor"),
  })

function renderRunningJob() {
  const [running, setRunning] = createSignal(true)
  let hook!: ReturnType<typeof useAgentJobEvents>
  const Harness = () => {
    hook = useAgentJobEvents(
      () => "job",
      () => "",
      running
    )
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  return { hook, setRunning }
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  stored = Array.from({ length: 1050 }, (_, index) => makeEvent(index + 1))
  mocks.listAgentJobEvents.mockReset()
  mocks.listAgentJobEvents.mockImplementation(
    async (_user: string, _job: string, since: number) => ({
      events: stored.filter((event) => event.id > since).slice(0, 100),
    })
  )
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("running job activity polls", () => {
  it("downloads only the last two pages of a long history", async () => {
    const { hook } = renderRunningJob()
    await waitFor(() => expect(hook.events()).toHaveLength(1050))

    mocks.listAgentJobEvents.mockClear()
    stored.push(makeEvent(1051))
    await poll()

    await waitFor(() => expect(hook.events()).toEqual(stored))
    expect(requestedCursors()).toEqual([900, 1000])
  })

  it("picks up an event that commits after one with a higher id", async () => {
    const late = stored.splice(994, 1)[0]
    const { hook } = renderRunningJob()
    await waitFor(() => expect(hook.events()).toHaveLength(1049))

    stored.splice(994, 0, late)
    await poll()

    await waitFor(() => expect(hook.events()).toEqual(stored))
  })

  it("replays the whole history once the job stops", async () => {
    const { hook, setRunning } = renderRunningJob()
    await waitFor(() => expect(hook.events()).toHaveLength(1050))

    mocks.listAgentJobEvents.mockClear()
    setRunning(false)
    flush()

    await waitFor(() =>
      expect(requestedCursors()).toEqual([
        0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000,
      ])
    )
  })
})
