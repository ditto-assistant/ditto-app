import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetch,
}))

import { approveAgentJob, createAgentJob } from "./agentJobs"
import { listenForDittoJobStarts } from "@/lib/dittoLiveActivityLifecycle"

describe("agent job Live Activity announcements", () => {
  beforeEach(() => mocks.fetch.mockReset())

  it("announces a direct task as soon as creation succeeds", async () => {
    const starts: Array<{ jobID: string; status: string }> = []
    const remove = listenForDittoJobStarts((start) => starts.push(start))
    const job = { id: "job-new", status: "pending" }
    mocks.fetch.mockResolvedValue(job)

    try {
      await createAgentJob("user-1", { prompt: "Do the work" })
      expect(starts).toEqual([
        expect.objectContaining({
          jobID: "job-new",
          status: "pending",
          job,
        }),
      ])
    } finally {
      remove()
    }
  })

  it("announces a task as soon as approval starts execution", async () => {
    const starts: Array<{ jobID: string; status: string }> = []
    const remove = listenForDittoJobStarts((start) => starts.push(start))
    mocks.fetch.mockResolvedValue({ jobId: "job-approved", status: "pending" })

    try {
      await approveAgentJob("user-1", "job-approved")
      expect(starts).toEqual([
        expect.objectContaining({
          jobID: "job-approved",
          status: "pending",
        }),
      ])
    } finally {
      remove()
    }
  })
})
