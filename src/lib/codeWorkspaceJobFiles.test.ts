import { describe, expect, it } from "vitest"

import type { AgentJob, AgentJobEvent } from "@/api/agentJobs"
import { extractCodeWorkspaceFileChanges } from "./codeWorkspaceJobFiles"

const baseJob: AgentJob = {
  id: "job-1",
  userId: "user-1",
  workspaceId: "workspace-1",
  status: "completed",
  prompt: "Update the workspace",
  model: "gpt-5.4-mini",
  billingMode: "subscription",
  timeoutSeconds: 900,
  tools: [],
  output: null,
  errorMessage: null,
  errorCode: null,
  modelCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  estimatedCostMillicents: 0,
  runtimeSeconds: 0,
  attempt: 1,
  maxAttempts: 1,
  createdAt: "2026-06-08T00:00:00.000Z",
  startedAt: "2026-06-08T00:00:00.000Z",
  completedAt: "2026-06-08T00:01:00.000Z",
  updatedAt: "2026-06-08T00:01:00.000Z",
}

const event = (payload: AgentJobEvent["payload"]): AgentJobEvent => ({
  id: 1,
  jobId: "job-1",
  eventType: "tool_call",
  payload,
  createdAt: "2026-06-08T00:00:30.000Z",
})

describe("extractCodeWorkspaceFileChanges", () => {
  it("extracts paths and stats from structured event payloads", () => {
    const changes = extractCodeWorkspaceFileChanges({
      job: baseJob,
      events: [
        event({
          tool: "write_file",
          path: "src/components/Code.tsx",
          additions: 8,
          deletions: 2,
        }),
      ],
    })

    expect(changes).toEqual([
      {
        path: "src/components/Code.tsx",
        additions: 8,
        deletions: 2,
      },
    ])
  })

  it("finds file mentions in job output", () => {
    const changes = extractCodeWorkspaceFileChanges({
      job: {
        ...baseJob,
        output:
          "Updated `src/lib/codeWorkspaceTree.ts` and docs/artifacts/rendering.md.",
      },
    })

    expect(changes.map((change) => change.path)).toEqual([
      "docs/artifacts/rendering.md",
      "src/lib/codeWorkspaceTree.ts",
    ])
  })

  it("deduplicates paths while preserving merged numeric stats", () => {
    const changes = extractCodeWorkspaceFileChanges({
      job: baseJob,
      events: [
        event({ path: "src/App.tsx", additions: 2, deletions: 1 }),
        event({ filePath: "src\\App.tsx", additions: 3, deletions: 0 }),
        event({ content: "Read src/App.tsx" }),
      ],
    })

    expect(changes).toEqual([
      {
        path: "src/App.tsx",
        additions: 5,
        deletions: 1,
      },
    ])
  })

  it("ignores URLs and strings that are not repo file paths", () => {
    const changes = extractCodeWorkspaceFileChanges({
      job: {
        ...baseJob,
        output:
          "See https://github.com/ditto-assistant/ditto-app and ordinary words.",
      },
      events: [event({ path: "not-a-file" })],
    })

    expect(changes).toEqual([])
  })
})
