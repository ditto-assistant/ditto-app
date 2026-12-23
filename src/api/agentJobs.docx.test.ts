import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetch,
}))

import { createDocxEditProposal, getAgentJobScope } from "./agentJobs"

describe("DOCX edit proposal transport", () => {
  beforeEach(() => mocks.fetch.mockReset())

  it("dispatches only the dedicated DOCX Studio endpoint with canonical scope", async () => {
    mocks.fetch.mockResolvedValue({ jobId: "docx-job-1" })
    const input = {
      prompt: "Use a navy theme",
      agentId: "miner-ops",
      jobId: "original-docx-job",
      title: "Risk report",
      artifactId: "artifact-1",
      path: "reports/risk.docx",
      baseRevision: 4,
      kgID: "app_feedback_owner",
    }

    await createDocxEditProposal("acting-member", input)

    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(mocks.fetch.mock.calls[0]?.[0]).toBe(
      "/api/v2/users/acting-member/agent/docx/proposals"
    )
    expect(mocks.fetch.mock.calls[0]?.[2]).toEqual({
      method: "POST",
      body: input,
    })
    expect(JSON.stringify(mocks.fetch.mock.calls[0])).not.toMatch(
      /replace_text|edit_plan|rewrite/
    )
  })

  it("resolves legacy scope by job ID without sending a guessed KG", async () => {
    mocks.fetch.mockResolvedValue({
      jobId: "legacy-shared",
      kgID: "app_feedback_owner",
    })

    await getAgentJobScope("acting-member", "legacy-shared")

    expect(mocks.fetch.mock.calls[0]?.[0]).toBe(
      "/api/v2/users/acting-member/agent/jobs/legacy-shared/scope"
    )
    expect(mocks.fetch.mock.calls[0]?.[2]).toBeUndefined()
    expect(mocks.fetch.mock.calls[0]?.[0]).not.toContain("?kg=")
  })
})
