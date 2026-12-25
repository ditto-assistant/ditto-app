import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"
import TeleportTabContent from "./TeleportTabContent"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  capsules: [] as unknown[],
  mirrors: [] as unknown[],
  offloadReady: false,
  capsuleLimit: -1,
  targetsError: false,
  targetsPending: false,
  endpointsError: false,
  ready: (): boolean => true,
  planTier: 3,
  endpoints: [
    { id: "ep-1", slug: "work", model: "openai/gpt-5.6-luna" },
    { id: "ep-2", slug: "play", model: "z-ai/glm-5.3-flash" },
  ] as Array<{ id: string; slug: string; model: string }>,
  statusEnabledCalls: [] as boolean[],
  launch: vi.fn(),
  verify: vi.fn(),
  del: vi.fn(),
  showConfirmationDialog: vi.fn(),
  setActiveThreadId: vi.fn(),
  navigate: vi.fn(),
  requestSettings: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({
  useNavigate: () => mocks.navigate,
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
  useInferenceEndpoints: () =>
    mocks.endpointsError
      ? {
          isSuccess: false,
          isPending: false,
          isError: true,
          data: undefined,
        }
      : {
          get isSuccess() {
            return mocks.ready()
          },
          get isPending() {
            return !mocks.ready()
          },
          isError: false,
          data: {
            endpoints: mocks.endpoints,
          },
        },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
    hideConfirmationDialog: vi.fn(),
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => "chat",
  requestSettings: mocks.requestSettings,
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

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn().mockResolvedValue(true),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (options: {
    queryKey: unknown
    url: unknown
    enabled?: () => boolean
  }) => {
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
        data: { capsules: mocks.capsules },
      }
    }
    if (name === "teleportCapsuleStatus") {
      const enabled = options.enabled ? options.enabled() : true
      if (options.enabled) mocks.statusEnabledCalls.push(enabled)
      if (!enabled) {
        return {
          isSuccess: false,
          isPending: false,
          isError: false,
          data: undefined,
        }
      }
      return {
        isSuccess: true,
        isPending: false,
        isError: false,
        data: {
          capsule: mocks.capsules[0],
          mirrors: mocks.mirrors,
          headGeneration: 3,
          bytesTotal: 734003200,
          offloadReady: mocks.offloadReady,
        },
      }
    }
    if (name === "teleportTargets") {
      if (mocks.targetsPending) {
        return {
          isSuccess: false,
          isPending: true,
          isError: false,
          data: undefined,
        }
      }
      if (mocks.targetsError) {
        return {
          isSuccess: false,
          isPending: false,
          isError: true,
          data: undefined,
        }
      }
      return {
        isSuccess: true,
        isPending: false,
        isError: false,
        data: {
          targets: [
            {
              target: "ditto-primary",
              providerId: "hippius",
              label: "Ditto (hippius)",
              required: true,
              available: true,
            },
            {
              target: "ditto-secondary",
              providerId: "backblaze",
              label: "Ditto (backblaze)",
              required: true,
              available: true,
            },
            {
              target: "user:b1",
              providerId: "hippius:b1",
              label: "My R2",
              required: false,
              available: false,
            },
          ],
          quotaGb: 250,
          capsuleLimit: mocks.capsuleLimit,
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
  lastPushedAt: new Date("2026-09-05T10:00:00Z"),
  lastPulledAt: null,
}

const mirrors = [
  {
    target: "ditto-primary",
    providerId: "hippius",
    generation: 3,
    status: "complete",
    verifiedAt: new Date("2026-09-05T10:01:00Z"),
    error: "",
    required: true,
  },
  {
    target: "ditto-secondary",
    providerId: "backblaze",
    generation: 3,
    status: "copying",
    verifiedAt: null,
    error: "",
    required: true,
  },
  {
    target: "user:b1",
    providerId: "hippius:b1",
    generation: 2,
    status: "failed",
    verifiedAt: null,
    error: "AccessDenied",
    required: false,
  },
]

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
    mocks.mirrors = []
    mocks.offloadReady = false
    mocks.capsuleLimit = -1
    mocks.targetsError = false
    mocks.targetsPending = false
    mocks.endpointsError = false
    mocks.ready = () => true
    mocks.planTier = 3
    mocks.endpoints = [
      { id: "ep-1", slug: "work", model: "openai/gpt-5.6-luna" },
      { id: "ep-2", slug: "play", model: "z-ai/glm-5.3-flash" },
    ]
    mocks.statusEnabledCalls = []
    mocks.launch.mockReset()
    mocks.verify.mockReset()
    mocks.del.mockReset()
    mocks.showConfirmationDialog.mockReset()
    mocks.setActiveThreadId.mockReset()
    mocks.navigate.mockReset()
    mocks.requestSettings.mockReset()
  })

  it("mounts only the first eight capsule cards until expanded", () => {
    mocks.capsules = Array.from({ length: 10 }, (_, i) => ({
      ...capsule,
      id: `c-${i}`,
    }))
    renderTab()
    expect(screen.getByTestId("teleport-capsule-c-7")).toBeInTheDocument()
    expect(screen.queryByTestId("teleport-capsule-c-8")).toBeNull()
    fireEvent.click(screen.getByText("Show more capsules"))
    flush()
    expect(screen.getByTestId("teleport-capsule-c-9")).toBeInTheDocument()
  })

  it("shows the CLI empty state when there are no capsules", () => {
    renderTab()
    expect(screen.getByTestId("teleport-empty")).toBeInTheDocument()
    expect(
      screen.getByText(/npx -y @heyditto\/cli teleport/)
    ).toBeInTheDocument()
    expect(screen.queryByTestId("teleport-locked-notice")).toBeNull()
  })

  it("shows only the upgrade notice when a locked plan has no capsules", () => {
    mocks.capsuleLimit = 0
    renderTab()
    expect(screen.getByTestId("teleport-locked-notice")).toBeInTheDocument()
    expect(screen.queryByTestId("teleport-empty")).toBeNull()
    expect(screen.queryByRole("button", { name: "Copy commands" })).toBeNull()
  })

  it("still lists capsules pushed before the plan was locked", () => {
    mocks.capsules = [capsule]
    mocks.capsuleLimit = 0
    renderTab()
    expect(screen.getByTestId("teleport-capsule-cap-1")).toBeInTheDocument()
  })

  it("waits for the plan's allowance before showing the CLI empty state", () => {
    mocks.targetsPending = true
    renderTab()
    expect(screen.queryByTestId("teleport-empty")).toBeNull()
    expect(screen.getByText("Loading capsules…")).toBeInTheDocument()
  })

  it("hides the CLI empty state when the API has no teleport routes", () => {
    mocks.targetsError = true
    renderTab()
    expect(
      screen.getByTestId("teleport-unavailable-notice")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("teleport-empty")).toBeNull()
  })

  it("renders a capsule with its mirrors and their states", () => {
    mocks.capsules = [capsule]
    mocks.mirrors = mirrors
    renderTab()
    expect(screen.getByTestId("teleport-capsule-cap-1")).toBeInTheDocument()
    expect(screen.getByText("heyditto-stack")).toBeInTheDocument()
    expect(screen.getByLabelText("Ditto storage: verified")).toBeInTheDocument()
    expect(screen.getByLabelText("Ditto backup: copying")).toBeInTheDocument()
    expect(screen.getByLabelText("Your bucket b1: failed")).toBeInTheDocument()
    expect(screen.queryByText("Safe to offload")).toBeNull()
    expect(screen.getByText("Ditto storage · required")).toBeInTheDocument()
    expect(screen.getByText("Ditto backup · required")).toBeInTheDocument()
    expect(screen.queryByText(/hippius|backblaze/)).toBeNull()
    expect(screen.getByText("My R2 · unavailable")).toBeInTheDocument()
    expect(screen.getByText(/250/)).toBeInTheDocument()
  })

  it("shows safe-to-offload when the server says every required mirror is verified", () => {
    mocks.capsules = [capsule]
    mocks.mirrors = mirrors
    mocks.offloadReady = true
    renderTab()
    expect(screen.getByText("Safe to offload")).toBeInTheDocument()
  })

  it("locks actions when the plan has no capsule allowance even at a high tier", () => {
    mocks.capsules = [capsule]
    mocks.capsuleLimit = 0
    renderTab()
    expect(screen.getByTestId("teleport-locked-notice")).toBeInTheDocument()
    expect(screen.getByLabelText("Verify heyditto-stack")).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "View plans" }))
    expect(mocks.requestSettings).toHaveBeenCalledExactlyOnceWith("usage")
  })

  it("disables actions with a plain notice when the API has no teleport routes", () => {
    mocks.capsules = [capsule]
    mocks.targetsError = true
    renderTab()
    expect(
      screen.getByTestId("teleport-unavailable-notice")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("teleport-locked-notice")).toBeNull()
    expect(screen.getByLabelText("Verify heyditto-stack")).toBeDisabled()
  })

  it("locks actions below the required tier while targets are pending or capsuleLimit is 0", () => {
    mocks.capsules = [capsule]
    mocks.planTier = 1
    mocks.capsuleLimit = 0
    renderTab()
    expect(screen.getByTestId("teleport-locked-notice")).toBeInTheDocument()
    expect(
      screen.getByLabelText("Open heyditto-stack in Ditto Code")
    ).toBeDisabled()
    expect(screen.getByLabelText("Verify heyditto-stack")).toBeDisabled()
    expect(screen.getByLabelText("Delete heyditto-stack")).toBeDisabled()
    expect(mocks.statusEnabledCalls).toContain(false)
    expect(
      screen.getByText("Mirror status unavailable while locked.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Checking mirrors…")).toBeNull()
  })

  it("unlocks actions for Plus/Pro users when the server grants capsule slots", () => {
    mocks.capsules = [capsule]
    mocks.planTier = 1
    mocks.capsuleLimit = 5
    renderTab()
    expect(screen.queryByTestId("teleport-locked-notice")).toBeNull()
    expect(screen.queryByRole("button", { name: "View plans" })).toBeNull()
    expect(
      screen.getByLabelText("Open heyditto-stack in Ditto Code")
    ).not.toBeDisabled()
    expect(screen.getByLabelText("Verify heyditto-stack")).not.toBeDisabled()
  })

  it("disables Open in Ditto Code on a capsule with no pushed generations", () => {
    mocks.capsules = [{ ...capsule, headGeneration: 0 }]
    renderTab()
    expect(
      screen.getByLabelText("Open heyditto-stack in Ditto Code")
    ).toBeDisabled()
    expect(
      screen.getByText("Push a generation before launching a cloud session")
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Verify heyditto-stack")).not.toBeDisabled()
  })

  it("disables Launch and explains endpoint requirement when user has no inference endpoints", async () => {
    mocks.capsules = [capsule]
    mocks.endpoints = []
    renderTab()
    fireEvent.click(screen.getByLabelText("Open heyditto-stack in Ditto Code"))
    flush()
    await screen.findByText(
      /Create an inference endpoint before launching a cloud session/
    )
    expect(screen.getByLabelText("Launch cloud session")).toBeDisabled()
  })

  it("keeps Launch disabled when the endpoints query fails", async () => {
    mocks.capsules = [capsule]
    mocks.endpointsError = true
    renderTab()
    fireEvent.click(screen.getByLabelText("Open heyditto-stack in Ditto Code"))
    flush()
    await screen.findByText("Could not load inference endpoints.")
    expect(screen.getByLabelText("Launch cloud session")).toBeDisabled()
  })

  it("asks for a new selection when the displayed endpoint disappears", async () => {
    const [ready, setReady] = createSignal(true)
    mocks.ready = ready
    mocks.capsules = [capsule]
    renderTab()
    fireEvent.click(screen.getByLabelText("Open heyditto-stack in Ditto Code"))
    flush()
    expect(await screen.findByLabelText("Launch cloud session")).toBeEnabled()
    setReady(false)
    flush()
    mocks.endpoints.splice(0, 1)
    setReady(true)
    flush()
    expect(
      await screen.findByText(/selected endpoint is no longer available/)
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Inference endpoint")).toHaveTextContent(
      "Choose another inference endpoint"
    )
    expect(screen.getByLabelText("Launch cloud session")).toBeDisabled()
    expect(mocks.launch).not.toHaveBeenCalled()
  })

  it("uses the first endpoint when it arrives after the dialog opens", async () => {
    const [ready, setReady] = createSignal(false)
    mocks.ready = ready
    mocks.capsules = [capsule]
    mocks.launch.mockResolvedValue({
      ok: { jobId: "job-1", threadId: "thread-9", agentId: "agent-1" },
    })
    renderTab()
    fireEvent.click(screen.getByLabelText("Open heyditto-stack in Ditto Code"))
    flush()
    expect(await screen.findByLabelText("Launch cloud session")).toBeDisabled()
    setReady(true)
    flush()
    fireEvent.click(screen.getByLabelText("Launch cloud session"))
    await waitFor(() =>
      expect(mocks.launch).toHaveBeenCalledWith(
        "cap-1",
        expect.objectContaining({ endpointId: "ep-1" })
      )
    )
  })

  it("launches a cloud session with the chosen harness, endpoint and prompt, then opens the thread", async () => {
    mocks.capsules = [capsule]
    mocks.launch.mockResolvedValue({
      ok: { jobId: "job-1", threadId: "thread-9", agentId: "agent-1" },
    })
    renderTab()
    fireEvent.click(screen.getByLabelText("Open heyditto-stack in Ditto Code"))
    flush()
    await screen.findByText("Launch")
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }))
    flush()
    fireEvent.input(screen.getByLabelText("First message (optional)"), {
      target: { value: "run the tests" },
    })
    flush()
    fireEvent.click(screen.getByLabelText("Launch cloud session"))
    flush()
    await waitFor(() => expect(mocks.launch).toHaveBeenCalledTimes(1))
    expect(mocks.launch).toHaveBeenCalledWith("cap-1", {
      harness: "codex",
      endpointId: "ep-1",
      prompt: "run the tests",
    })
    await waitFor(() =>
      expect(mocks.setActiveThreadId).toHaveBeenCalledWith("thread-9")
    )
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("opens a launched thread in the graph that holds it, not the selected one", async () => {
    // Live QA 2026-09-27: with a team graph selected, a session recorded in
    // another graph opened under the selected graph and failed with "You
    // don't have access to that conversation".
    mocks.capsules = [capsule]
    mocks.launch.mockResolvedValue({
      ok: {
        jobId: "job-1",
        threadId: "external:inference-42cc",
        agentId: "agent-1",
        graphAlias: "omniaura/ditto",
        threadUrl: "",
      },
    })
    renderTab()
    fireEvent.click(screen.getByLabelText("Open heyditto-stack in Ditto Code"))
    flush()
    await screen.findByText("Launch")
    fireEvent.click(screen.getByLabelText("Launch cloud session"))
    flush()
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith(
        "/chat/external%3Ainference-42cc?graph=omniaura%2Fditto"
      )
    )
    expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
  })

  it("asks for confirmation before deleting a capsule", () => {
    mocks.capsules = [capsule]
    renderTab()
    fireEvent.click(screen.getByLabelText("Delete heyditto-stack"))
    flush()
    expect(mocks.showConfirmationDialog).toHaveBeenCalledTimes(1)
    expect(mocks.del).not.toHaveBeenCalled()
  })
})
