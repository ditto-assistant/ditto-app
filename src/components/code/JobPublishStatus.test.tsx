import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { type AgentJob, JobPublishSummarySchema } from "@/api/agentJobs"
import { TASK_STATUS_LABEL } from "./CodeTaskBar"
import { effectiveTaskStatusLabel, JobPublishStatus } from "./JobPublishStatus"

function makeJob(overrides: Partial<AgentJob> = {}): AgentJob {
  return {
    id: "job-1",
    userId: "u1",
    kgId: "",
    workspaceId: "ws-1",
    status: "awaiting_approval",
    prompt: "Build and publish guide",
    model: "claude",
    billingMode: "credits",
    timeoutSeconds: 600,
    tools: [],
    modelCalls: 1,
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
    estimatedCostMillicents: 10,
    runtimeSeconds: 12,
    attempt: 1,
    maxAttempts: 1,
    createdAt: "2026-12-09T17:00:00Z",
    updatedAt: "2026-12-09T17:01:00Z",
    ...overrides,
  }
}

describe("JobPublishStatus", () => {
  it("reports staged and pending approval honestly without showing live links", () => {
    const job = makeJob({
      status: "awaiting_approval",
      publishSummary: {
        state: "pending_approval",
        summary: "Nothing live yet: 1 staged, 1 pending approval",
        live: [],
        staged: [
          {
            bundleId: "bundle-1",
            projectDir: "aging-in-place-guide",
            entrypoint: "index.html",
            fileCount: 8,
            totalBytes: 42000,
            status: "staged",
          },
        ],
        pendingApprovals: [
          {
            approvalId: "appr-1",
            toolName: "publish_site",
            status: "pending",
            subdomain: "aging-in-place-guide",
            summary: "Publish site to aging-in-place-guide.heyditto.app",
            createdAt: "2026-12-09T17:01:00Z",
          },
        ],
      },
    })

    expect(effectiveTaskStatusLabel(job, TASK_STATUS_LABEL)).toBe(
      "Awaiting publish approval"
    )

    render(() => <JobPublishStatus job={job} />)
    expect(
      screen.getByTestId("job-publish-summary-text").textContent
    ).toContain("Nothing live yet")
    expect(screen.queryByTestId("job-publish-live-list")).toBeNull()
    expect(
      screen.getByTestId("job-publish-pending-list").textContent
    ).toContain("aging-in-place-guide.heyditto.app")
    expect(screen.getByTestId("job-publish-staged-list").textContent).toContain(
      "aging-in-place-guide"
    )
  })

  it("shows both live URLs and pending custom-domain approvals when partial", () => {
    const job = makeJob({
      status: "awaiting_approval",
      publishSummary: {
        state: "partial",
        summary: "1 live, 1 pending approval",
        live: [
          {
            targetKind: "static_bundle",
            hostname: "aging-in-place-guide.heyditto.app",
            url: "https://aging-in-place-guide.heyditto.app",
            bundleId: "bundle-1",
            fileCount: 8,
          },
        ],
        staged: [],
        pendingApprovals: [
          {
            approvalId: "appr-2",
            toolName: "attach_custom_domain",
            status: "pending",
            hostname: "guide.example.com",
            createdAt: "2026-12-09T17:02:00Z",
          },
        ],
      },
    })

    render(() => <JobPublishStatus job={job} />)
    const liveList = screen.getByTestId("job-publish-live-list")
    expect(liveList.textContent).toContain("aging-in-place-guide.heyditto.app")
    expect(liveList.textContent).toContain("8 files")
    const link = liveList.querySelector("a")
    expect(link?.getAttribute("href")).toBe(
      "https://aging-in-place-guide.heyditto.app"
    )
    expect(
      screen.getByTestId("job-publish-pending-list").textContent
    ).toContain("guide.example.com")
  })

  it("renders non-HTTPS publish URLs as plain text rather than clickable links", () => {
    const job = makeJob({
      status: "completed",
      publishSummary: {
        state: "live",
        summary: "1 live",
        live: [
          {
            targetKind: "static_bundle",
            hostname: "evil.example",
            url: "javascript:alert(1)",
          },
        ],
        staged: [],
        pendingApprovals: [],
      },
    })

    render(() => <JobPublishStatus job={job} />)
    const liveList = screen.getByTestId("job-publish-live-list")
    expect(liveList.querySelector("a")).toBeNull()
    expect(liveList.textContent).toContain("evil.example")
  })

  it("renders nothing when publishSummary is absent", () => {
    const job = makeJob({ status: "completed", publishSummary: undefined })
    expect(effectiveTaskStatusLabel(job, TASK_STATUS_LABEL)).toBe("Completed")
    render(() => <JobPublishStatus job={job} />)
    expect(screen.queryByTestId("job-publish-status")).toBeNull()
  })

  it("normalizes null and omitted publishSummary arrays to empty arrays", () => {
    const fromNull = JobPublishSummarySchema.parse({
      state: "none",
      summary: "Nothing live",
      live: null,
      staged: null,
      pendingApprovals: null,
    })
    expect(fromNull.live).toEqual([])
    expect(fromNull.staged).toEqual([])
    expect(fromNull.pendingApprovals).toEqual([])

    const fromOmitted = JobPublishSummarySchema.parse({
      state: "none",
      summary: "Nothing live",
    })
    expect(fromOmitted.live).toEqual([])
    expect(fromOmitted.staged).toEqual([])
    expect(fromOmitted.pendingApprovals).toEqual([])
  })
})
