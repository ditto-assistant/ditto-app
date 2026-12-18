import { fireEvent, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createRoot, Loading } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import { T } from "@/i18n"
import { CodeSurface } from "./CodeSurface"

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  job: {
    id: "code-job",
    status: "completed",
    kgId: "kg-a",
    prompt: "Fix the build",
  } as AgentJob,
}))

vi.mock("@/i18n", async (importOriginal) => {
  const i18n = await importOriginal<typeof import("@/i18n")>()
  return { ...i18n, T: vi.fn(i18n.T) }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "code-user" }),
    accountScopedStateVersion: () => 0,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "kg-a",
    ready: true,
    canWrite: true,
  }),
  writableActiveGraphTarget: () => ({ kgID: "kg-a" }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: vi.fn(),
  useAgentJobActions: () => ({
    approveJob: vi.fn(),
    deleteJob: vi.fn(),
    cancelJob: vi.fn(),
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))
vi.mock("@/hooks/useDittoCodeSettings", () => ({
  useDittoCodeSettings: () => ({
    harness: "",
    model: "",
    customInstructions: "",
  }),
}))
vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => [],
  }),
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useSavedKeys: () => () => [],
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({}),
}))
vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => () => true }))
vi.mock("./CodeGateCard", () => ({
  CodeGateCard: () => null,
  useCodeGate: () => ({ state: () => "ready" }),
}))
vi.mock("./CodeSidebarPanel", () => ({ CodeSidebarPanel: () => null }))
vi.mock("./CodeRemotePanel", () => ({
  CodeConnectedHostsStrip: () => null,
}))
vi.mock("./CodeAttentionStrip", () => ({
  CodeAttentionStrip: () => null,
}))
vi.mock("./useCodeTasks", () => ({
  useCodeTaskList: () => ({ jobs: () => [mocks.job] }),
  useCodeTask: () => () => mocks.job,
}))
vi.mock("./codeModeState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./codeModeState")>()),
  selectedCodeTask: () => mocks.job.id,
}))
vi.mock("@/components/agent-tasks/AgentJobDetail", () => ({
  AgentJobDetail: (props: {
    job: AgentJob
    onDelete: (jobId: string) => Promise<void>
  }) => (
    <button type="button" onClick={() => void props.onDelete(props.job.id)}>
      Delete {props.job.id}
    </button>
  ),
}))

describe("Code task deletion", () => {
  // A click handler has no reactive owner, and production Solid throws
  // NoOwnerError when <T> reads its context there. Dev Solid gives each
  // component a devtools owner, so a bare <T> neither throws nor warns in
  // tests: assert instead that the click renders no <T> (DITTO-1936).
  it("asks to delete a task without rendering components in the click", async () => {
    render(() => (
      <QueryClientProvider client={new QueryClient()}>
        <Loading fallback={null}>
          <CodeSurface />
        </Loading>
      </QueryClientProvider>
    ))
    const remove = await screen.findByRole("button", {
      name: "Delete code-job",
    })
    vi.mocked(T).mockClear()
    await fireEvent.click(remove)
    expect(T).not.toHaveBeenCalled()
    expect(mocks.confirm).toHaveBeenCalledOnce()

    // The provider renders the content later, under its own owner.
    const { content } = mocks.confirm.mock.calls[0]![0] as {
      content: () => unknown
    }
    createRoot((dispose) => {
      content()
      dispose()
    })
    expect(T).toHaveBeenCalledOnce()
  })
})
