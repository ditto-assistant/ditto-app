import { createRoot, createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentJobListResponse } from "@/api/agentJobs"

let readJobs!: () => AgentJobListResponse
let readDataUpdatedAt!: () => number

vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobsList: () => ({
    get data() {
      return readJobs()
    },
    get dataUpdatedAt() {
      return readDataUpdatedAt()
    },
    status: "success",
    fetchStatus: "idle",
    isPending: false,
    isLoading: false,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "sim-user-001" }) }),
}))

vi.mock("@/api/agentJobs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentJobs")>()),
  getAgentJobArtifacts: vi.fn(),
  listAgentJobEvents: vi.fn(),
}))

import { clearCardProviders } from "@/a2ui/providers/live"
import { useTaskCards } from "./useTaskCards"

afterEach(clearCardProviders)

const jobsResponse = (title: string): AgentJobListResponse => ({
  jobs: [
    {
      id: "job-1",
      userId: "sim-user-001",
      kgId: "",
      workspaceId: "workspace-1",
      prompt: title,
      title,
      status: "running",
      model: "gemini-2.5-pro",
      billingMode: "included",
      timeoutSeconds: 600,
      tools: [],
      createdAt: "2026-09-16T12:00:00Z",
      updatedAt: "2026-09-16T12:00:00Z",
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      runtimeSeconds: 0,
      estimatedCostMillicents: 0,
      attempt: 1,
      maxAttempts: 1,
    },
  ],
  total: 1,
})

describe("useTaskCards", () => {
  it("does not subscribe the composer owner to the jobs data resource", () => {
    createRoot((dispose) => {
      const [jobs, setJobs] = createSignal(jobsResponse("First task"))
      const [dataUpdatedAt, setDataUpdatedAt] = createSignal(1)
      readJobs = jobs
      readDataUpdatedAt = dataUpdatedAt

      const cards = useTaskCards()
      const first = cards.tasks()
      expect(first[0]?.title).toBe("First task")

      // A Solid Query resource notification alone must not re-enter the memo;
      // doing so lets a later observer update flip the composer's Suspense
      // boundary and detach its focused textarea.
      setJobs(jobsResponse("Second task"))
      expect(cards.tasks()).toBe(first)

      // The ordinary result-store timestamp remains the reactive update path.
      setDataUpdatedAt(2)
      expect(cards.tasks()[0]?.title).toBe("Second task")
      dispose()
    })
  })
})
