import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  CodeThreadStateSchema,
  formatPRCILabel,
  formatPRReviewLabel,
  formatPRStateBadge,
  settleCodeThread,
  unsettleCodeThread,
} from "@/api/codeThreadState"
import { followUpAgentJob } from "@/api/agentJobs"
import { createTeleportHandoff, TeleportHarnessSchema } from "@/api/teleport"

const fetchMocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: fetchMocks.fetchDittoAPI,
  fetchDittoAPIOrThrow: fetchMocks.fetchDittoAPIOrThrow,
}))

describe("codeThreadState, followUpAgentJob, and teleport handoff API", () => {
  beforeEach(() => {
    fetchMocks.fetchDittoAPI.mockReset()
    fetchMocks.fetchDittoAPIOrThrow.mockReset()
  })

  it("parses code-state with settled status and live GitHub PR badges", () => {
    const parsed = CodeThreadStateSchema.parse({
      threadId: "external:inference-code-1",
      status: "active",
      settled: true,
      settledAt: "2026-12-09T18:00:00Z",
      latestJobId: "job-1",
      latestJobStatus: "completed",
      pullRequests: [
        {
          repository: "ditto-assistant/backend",
          number: 5650,
          url: "https://github.com/ditto-assistant/backend/pull/5650",
          title: "GitHub PR tracking",
          state: "open",
          isDraft: false,
          headSha: "8123e8ed3fd66e90ebd69f6b0c6369c0d3c1fe63",
          reviewStatus: "approved",
          ciStatus: "success",
        },
        {
          repository: "ditto-assistant/ditto-cli",
          number: 192,
          url: "https://github.com/ditto-assistant/ditto-cli/pull/192",
          state: "draft",
          isDraft: true,
          reviewStatus: "changes_requested",
          ciStatus: "pending",
        },
      ],
    })

    expect(parsed.settled).toBe(true)
    expect(parsed.pullRequests).toHaveLength(2)
    expect(formatPRStateBadge(parsed.pullRequests[0])).toEqual({
      label: "Open",
      tone: "outline",
    })
    expect(formatPRStateBadge(parsed.pullRequests[1])).toEqual({
      label: "Draft",
      tone: "secondary",
    })
    expect(formatPRReviewLabel(parsed.pullRequests[0].reviewStatus)).toBe(
      "Approved"
    )
    expect(formatPRReviewLabel(parsed.pullRequests[1].reviewStatus)).toBe(
      "Changes requested"
    )
    expect(formatPRCILabel(parsed.pullRequests[0].ciStatus)).toBe("CI passing")
    expect(formatPRCILabel(parsed.pullRequests[1].ciStatus)).toBe("CI running")
  })

  it("posts settle and unsettle with optional kg scope", async () => {
    fetchMocks.fetchDittoAPIOrThrow.mockResolvedValue({
      threadId: "t-1",
      status: "active",
      settled: true,
      settledAt: "2026-12-09T18:00:00Z",
      pullRequests: [],
    })
    await settleCodeThread("t-1", "app_1_owner")
    expect(fetchMocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/threads/t-1/settle?kg=app_1_owner",
      expect.anything(),
      { method: "POST", body: {} }
    )

    await unsettleCodeThread("t-1")
    expect(fetchMocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/threads/t-1/unsettle",
      expect.anything(),
      { method: "POST", body: {} }
    )
  })

  it("distinguishes approval_required (202) and dispatched (201) follow-up responses", async () => {
    fetchMocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      kind: "job_approval_proposal",
      status: "awaiting_approval",
      requiresApproval: true,
      approvalReason: "publish_or_deploy",
      requiresPublishApproval: true,
      jobId: "child-1",
      parentJobId: "parent-1",
      workspaceId: "ws-1",
      prompt: "Publish the guide",
    })
    const proposalRes = await followUpAgentJob("u-1", "parent-1", {
      prompt: "Publish the guide",
      publish: true,
    })
    expect(proposalRes.kind).toBe("approval_required")
    if (proposalRes.kind === "approval_required") {
      expect(proposalRes.proposal.requiresPublishApproval).toBe(true)
      expect(proposalRes.proposal.workspaceId).toBe("ws-1")
    }

    fetchMocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      id: "child-2",
      userId: "u-1",
      kgId: "",
      workspaceId: "ws-1",
      status: "pending",
      prompt: "Add unit tests",
      model: "claude-sonnet-4-6",
      billingMode: "ditto_tokens",
      timeoutSeconds: 2700,
      tools: [],
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostMillicents: 0,
      runtimeSeconds: 0,
      attempt: 1,
      maxAttempts: 1,
      createdAt: "2026-12-09T18:00:00Z",
      updatedAt: "2026-12-09T18:00:00Z",
    })
    const dispatchedRes = await followUpAgentJob("u-1", "parent-1", {
      prompt: "Add unit tests",
    })
    expect(dispatchedRes.kind).toBe("dispatched")
  })

  it("supports pi harness and Cloud Local handoff creation", async () => {
    expect(TeleportHarnessSchema.parse("pi")).toBe("pi")
    fetchMocks.fetchDittoAPI.mockResolvedValueOnce({
      ok: {
        id: "ho-1",
        status: "completed",
        sourceKind: "agent_job",
        sourceId: "job-1",
        targetKind: "cloud_local",
        harnessKind: "pi",
        workspaceId: "ws-1",
      },
    })
    const res = await createTeleportHandoff({
      sourceKind: "agent_job",
      sourceId: "job-1",
      targetKind: "cloud_local",
      targetHostId: "host-1",
      harness: "pi",
    })
    expect(res.ok?.targetKind).toBe("cloud_local")
    expect(res.ok?.status).toBe("completed")
    expect(fetchMocks.fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v5/teleport/handoffs",
      expect.anything(),
      expect.objectContaining({ method: "POST" })
    )
  })

  it("parses single-PR response with threadId before list response and bare handoff with extra handoff field", async () => {
    fetchMocks.fetchDittoAPIOrThrow.mockImplementationOnce(
      async (_path: string, schema: { parse: (v: unknown) => unknown }) =>
        schema.parse({
          id: "pr-9",
          threadId: "t-9",
          repository: "ditto-assistant/backend",
          number: 5650,
          url: "https://github.com/ditto-assistant/backend/pull/5650",
          state: "open",
        })
    )
    const { linkCodeThreadPullRequest } = await import("./codeThreadState")
    const linked = await linkCodeThreadPullRequest("t-9", {
      repository: "ditto-assistant/backend",
      number: 5650,
    })
    expect("number" in linked && linked.number).toBe(5650)

    fetchMocks.fetchDittoAPI.mockImplementationOnce(
      async (_path: string, schema: { parse: (v: unknown) => unknown }) => ({
        ok: schema.parse({
          id: "ho-outer",
          status: "completed",
          handoff: { id: "ho-nested", status: "failed" },
        }),
      })
    )
    const handoffRes = await createTeleportHandoff({
      sourceKind: "agent_job",
      sourceId: "job-1",
      targetKind: "cloud",
    })
    expect(handoffRes.ok?.id).toBe("ho-outer")
  })
})
