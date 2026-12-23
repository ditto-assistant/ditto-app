import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearHarnessSetup,
  harnessSetupRequest,
  selectedHarnessForJob,
} from "@/lib/harnessSetupFlow"

const mocks = vi.hoisted(() => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    ready: true,
    canWrite: true,
    kgID: "graph-1",
  }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: vi.fn(),
  useAgentJobDetail: () => ({ isPending: false, data: undefined }),
  useAgentJobScope: () => ({ isSuccess: false, data: undefined }),
  useAgentJobArtifacts: () => ({ isPending: true, data: undefined }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useAgentTaskNavigation", () => ({ requestAgentTask: vi.fn() }))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/hooks/useKeyStorage", () => ({
  useUserKeyStorage: () => ({ isPending: false, data: { keys: [] } }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))
vi.mock("@/api/agentJobs", () => ({
  approveAgentJob: vi.fn(),
  cancelAgentJob: vi.fn(),
}))

import { JobApprovalCard } from "./JobApprovalCard"

const proposal = {
  kind: "job_approval_proposal" as const,
  status: "awaiting_approval",
  jobId: "job-setup",
  prompt: "Fix the repository bug",
  kgID: "graph-1",
}

describe("JobApprovalCard harness setup", () => {
  beforeEach(() => {
    clearHarnessSetup()
    mocks.requestSettings.mockReset()
    mocks.setSettingsSurfaceTab.mockReset()
  })

  it.each([
    ["Claude Code", "claude-code", "claude"],
    ["Codex", "codex", "openai"],
    ["Cursor", "cursor", "cursor"],
  ] as const)(
    "routes %s to its provider and retains the pending job",
    (label, harness, provider) => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      const view = render(() => (
        <QueryClientProvider client={client}>
          <JobApprovalCard proposal={proposal} />
        </QueryClientProvider>
      ))
      fireEvent.change(
        screen.getByRole("combobox", { name: "Execution harness" }),
        {
          target: { value: harness },
        }
      )
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: `Configure ${label}` })
      )
      flush()
      // Execution keys are provider keys, which live on Models (DITTO-2127).
      expect(mocks.requestSettings).toHaveBeenCalledExactlyOnceWith("models")
      expect(harnessSetupRequest()).toMatchObject({
        userId: "u1",
        kgID: "graph-1",
        jobId: "job-setup",
        harness,
        provider,
      })
      view.unmount()
      expect(
        selectedHarnessForJob("u1", "graph-1", "job-setup", "ditto-code")
      ).toBe(harness)
    }
  )
})
