/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import TeleportTabContent from "./TeleportTabContent"

const mocks = vi.hoisted(() => ({
  capsules: [] as unknown[],
  requiredTier: 3,
  planTier: 3,
  launch: vi.fn(),
  verify: vi.fn(),
  del: vi.fn(),
  showConfirmationDialog: vi.fn(),
  setActiveThreadId: vi.fn(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronDown: Icon,
    ClipboardCopy: Icon,
    Cloud: Icon,
    HardDrive: Icon,
    Loader2: Icon,
    Lock: Icon,
    RefreshCw: Icon,
    Rocket: Icon,
    ShieldCheck: Icon,
    Trash2: Icon,
    X: Icon,
    XIcon: Icon,
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "test-user" }),
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    isSuccess: true,
    isPending: false,
    data: { planTier: mocks.planTier },
  }),
}))

vi.mock("@/hooks/usePlanTierName", () => ({
  usePlanTierName: () => () => "Hero",
}))

vi.mock("@/hooks/useInferenceEndpoints", () => ({
  useInferenceEndpoints: () => ({
    isSuccess: true,
    isPending: false,
    data: {
      endpoints: [
        { id: "ep-1", slug: "work", model: "openai/gpt-5.6-luna" },
        { id: "ep-2", slug: "play", model: "z-ai/glm-5.3-flash" },
      ],
    },
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
    hideConfirmationDialog: vi.fn(),
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "chat",
  returnFromSettings: vi.fn(),
  setMainSurface: vi.fn(),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { settings: "settings" },
  useModal: () => ({
    createCloseHandler: () => vi.fn(),
    getModalState: () => false,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ setActiveThreadId: mocks.setActiveThreadId }),
}))

vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn().mockResolvedValue(true),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: { queryKey: unknown; url: unknown }) => {
    const key =
      typeof options.queryKey === "function"
        ? (options.queryKey as () => unknown)()
        : options.queryKey
    const name = Array.isArray(key) ? String(key[0]) : String(key)
    if (name === "teleportCapsules") {
      return {
        isSuccess: true,
        isPending: false,
        isError: false,
        data: {
          capsules: mocks.capsules,
          limit: -1,
          used: mocks.capsules.length,
          requiredTier: mocks.requiredTier,
        },
      }
    }
    if (name === "teleportMirrorTargets") {
      return {
        isSuccess: true,
        isPending: false,
        isError: false,
        data: {
          targets: [
            {
              id: "ditto-primary",
              kind: "ditto-primary",
              label: "Ditto storage",
              required: true,
              bucketId: "",
            },
            {
              id: "user:b1",
              kind: "user",
              label: "My R2",
              required: false,
              bucketId: "b1",
            },
          ],
        },
      }
    }
    return {
      isSuccess: true,
      isPending: false,
      isError: false,
      data: undefined,
    }
  },
}))

vi.mock("@/api/teleport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/teleport")>()
  return {
    ...actual,
    launchTeleportCloudSession: mocks.launch,
    verifyTeleportCapsule: mocks.verify,
    deleteTeleportCapsule: mocks.del,
  }
})

const capsule = {
  id: "cap-1",
  name: "heyditto-stack",
  rootKind: "folder",
  machine: {
    hostname: "peytons-mbp",
    os: "darwin",
    arch: "arm64",
    cliVersion: "2.2.0",
  },
  harnessKind: "claude-code",
  harnessSessionId: "52307f99-8b07-4807-b150-d1c80d8c3fec",
  headGeneration: 3,
  mirrorPolicy: { mode: "all", targets: [] },
  bytesTotal: 734003200,
  chunkCount: 41,
  agentId: "",
  threadId: "",
  status: "active",
  lastPushedAt: "2026-09-05T10:00:00Z",
  lastPulledAt: null,
  mirrors: [
    {
      target: "ditto-primary",
      providerId: "hippius",
      generation: 3,
      status: "complete",
      verifiedAt: "2026-09-05T10:01:00Z",
      error: "",
    },
    {
      target: "ditto-secondary",
      providerId: "backblaze",
      generation: 3,
      status: "copying",
      verifiedAt: null,
      error: "",
    },
    {
      target: "user:b1",
      providerId: "hippius:b1",
      generation: 2,
      status: "failed",
      verifiedAt: null,
      error: "AccessDenied",
    },
  ],
}

function renderTab() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <TeleportTabContent />
    </QueryClientProvider>
  ))
}

describe("TeleportTabContent", () => {
  beforeEach(() => {
    mocks.capsules = []
    mocks.planTier = 3
    mocks.requiredTier = 3
    mocks.launch.mockReset()
    mocks.verify.mockReset()
    mocks.del.mockReset()
    mocks.showConfirmationDialog.mockReset()
    mocks.setActiveThreadId.mockReset()
  })

  it("shows the CLI empty state when there are no capsules", () => {
    renderTab()
    expect(screen.getByTestId("teleport-empty")).toBeInTheDocument()
    expect(
      screen.getByText(/npx -y @heyditto\/cli teleport/)
    ).toBeInTheDocument()
    expect(screen.queryByTestId("teleport-locked-notice")).toBeNull()
  })

  it("renders a capsule with its mirrors and their states", () => {
    mocks.capsules = [capsule]
    renderTab()
    expect(screen.getByTestId("teleport-capsule-cap-1")).toBeInTheDocument()
    expect(screen.getByText("heyditto-stack")).toBeInTheDocument()
    expect(screen.getByLabelText("Ditto storage: verified")).toBeInTheDocument()
    expect(screen.getByLabelText("Ditto backup: copying")).toBeInTheDocument()
    expect(screen.getByLabelText("Your bucket b1: failed")).toBeInTheDocument()
    expect(screen.queryByText("Safe to offload")).toBeNull()
    expect(screen.getByText("Ditto storage · required")).toBeInTheDocument()
  })

  it("locks actions below the required tier and shows the upgrade notice", () => {
    mocks.capsules = [capsule]
    mocks.planTier = 1
    renderTab()
    expect(screen.getByTestId("teleport-locked-notice")).toBeInTheDocument()
    expect(
      screen.getByLabelText("Open heyditto-stack in Ditto Code")
    ).toBeDisabled()
    expect(screen.getByLabelText("Verify heyditto-stack")).toBeDisabled()
    expect(screen.getByLabelText("Delete heyditto-stack")).toBeDisabled()
  })

  it("launches a cloud session with the chosen harness, endpoint and prompt, then opens the thread", async () => {
    mocks.capsules = [capsule]
    mocks.launch.mockResolvedValue({
      ok: { jobId: "job-1", threadId: "thread-9", agentId: "agent-1" },
    })
    renderTab()
    fireEvent.click(screen.getByLabelText("Open heyditto-stack in Ditto Code"))
    await screen.findByText("Launch")
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }))
    fireEvent.input(screen.getByLabelText("First message (optional)"), {
      target: { value: "run the tests" },
    })
    fireEvent.click(screen.getByLabelText("Launch cloud session"))
    await waitFor(() => expect(mocks.launch).toHaveBeenCalledTimes(1))
    expect(mocks.launch).toHaveBeenCalledWith("cap-1", {
      harness: "codex",
      endpointId: "ep-1",
      prompt: "run the tests",
    })
    await waitFor(() =>
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("thread-9")
    )
  })

  it("asks for confirmation before deleting a capsule", () => {
    mocks.capsules = [capsule]
    renderTab()
    fireEvent.click(screen.getByLabelText("Delete heyditto-stack"))
    expect(mocks.showConfirmationDialog).toHaveBeenCalledTimes(1)
    expect(mocks.del).not.toHaveBeenCalled()
  })
})
