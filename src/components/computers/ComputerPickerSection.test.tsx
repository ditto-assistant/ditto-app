import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComputersList } from "@/api/computers"
import { ComputerPickerSection } from "./ComputerPickerSection"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn(),
  browserOpen: vi.fn(() => false),
  requestBrowser: vi.fn(),
  requestLocalComputerLiveView: vi.fn(),
  confirm: vi.fn().mockResolvedValue(true),
  toastSuccess: vi.fn(),
  notifyError: vi.fn(),
  activeThreadId: vi.fn(() => "thread-alpha"),
  activeKgId: vi.fn(() => ""),
  authUser: vi.fn(() => ({ uid: "user-1" })),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPIOrThrow(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.authUser, loading: () => false }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: mocks.activeThreadId }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => mocks.activeKgId,
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  browserOpen: () => mocks.browserOpen(),
  requestBrowser: (...args: unknown[]) => mocks.requestBrowser(...args),
  requestLocalComputerLiveView: (...args: unknown[]) =>
    mocks.requestLocalComputerLiveView(...args),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: mocks.confirm }),
}))
vi.mock("@/lib/toast", () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: vi.fn(),
    info: vi.fn(),
  },
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => mocks.notifyError(...args),
}))

function sampleComputersList(
  selectedComputerId = "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301"
): ComputersList {
  return {
    threadId: "thread-alpha",
    kgId: "",
    selectedComputerId,
    defaultComputerId: "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301",
    computers: [
      {
        id: "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301",
        kind: "cloud",
        name: "Cloud computer",
        displayName: "Cloud computer",
        platform: "linux",
        presence: "running",
        online: true,
        enabled: true,
        selected:
          selectedComputerId === "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301",
        capabilities: {
          screen: true,
          input: true,
          browserCdp: true,
          shell: true,
        },
        cloud: {
          available: true,
          running: true,
          provider: "sn94",
          egress: { mode: "desktop", hostName: "MacBook Pro" },
        },
      },
      {
        id: "host:11111111-1111-4111-8111-111111111111",
        hostId: "11111111-1111-4111-8111-111111111111",
        kind: "local",
        name: "Peyton's MacBook Pro",
        displayName: "MacBook Pro",
        platform: "darwin",
        presence: "online",
        online: true,
        enabled: true,
        selected:
          selectedComputerId === "host:11111111-1111-4111-8111-111111111111",
        keyAlg: "secure-enclave-p256",
        keyFingerprint:
          "sha256:9f24a10bc7e348d1f6a829e4c51073b8d9e2a41c7803f5d1a6b4e9c210f8a3c4",
        capabilities: {
          screen: true,
          input: true,
          browserCdp: false,
          shell: false,
          permissions: { screenRecording: true, accessibility: true },
          apps: ["Google Chrome"],
        },
      },
      {
        id: "host:22222222-2222-4222-8222-222222222222",
        hostId: "22222222-2222-4222-8222-222222222222",
        kind: "local",
        name: "Studio Mac",
        displayName: "Studio Mac",
        platform: "darwin",
        presence: "asleep",
        online: false,
        enabled: true,
        selected:
          selectedComputerId === "host:22222222-2222-4222-8222-222222222222",
        capabilities: {
          screen: true,
          input: true,
          browserCdp: false,
          shell: false,
          permissions: { screenRecording: true, accessibility: true },
        },
      },
    ],
  }
}

describe("ComputerPickerSection", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(["features", "user-1"], {
      features: { local_computers: true },
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    mocks.confirm.mockResolvedValue(true)
    mocks.browserOpen.mockReturnValue(false)
  })

  it("renders cloud + enrolled Macs and persists per-chat selection", async () => {
    let currentSelection = "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301"
    mocks.fetchDittoAPIOrThrow.mockImplementation(
      (
        url: string,
        _schema: unknown,
        opts?: { method?: string; body?: Record<string, unknown> }
      ) => {
        if (url.startsWith("/api/v5/computers?")) {
          return Promise.resolve(sampleComputersList(currentSelection))
        }
        if (url === "/api/v5/computers/selection" && opts?.method === "PUT") {
          currentSelection = String(opts.body?.computerId ?? currentSelection)
          return Promise.resolve({
            threadId: "thread-alpha",
            kgId: "",
            selectedComputerId: currentSelection,
            defaultComputerId: "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301",
          })
        }
        return Promise.reject(new Error(`unexpected url ${url}`))
      }
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ComputerPickerSection />
      </QueryClientProvider>
    ))

    await screen.findByText("MacBook Pro")
    expect(screen.getByText("Cloud computer")).toBeVisible()
    expect(screen.getByText("Studio Mac")).toBeVisible()
    expect(screen.getByText("Asleep")).toBeVisible()

    // Select MacBook Pro for this chat
    const macButton = screen.getByRole("button", { name: /^MacBook Pro/ })
    await fireEvent.click(macButton)

    await waitFor(() => {
      expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
        "/api/v5/computers/selection",
        expect.anything(),
        expect.objectContaining({
          method: "PUT",
          body: {
            threadId: "thread-alpha",
            kgId: "",
            computerId: "host:11111111-1111-4111-8111-111111111111",
          },
        })
      )
    })

    // View button opens live view for the enrolled Mac
    const viewBtn = await screen.findByTestId(
      "computer-row-view-11111111-1111-4111-8111-111111111111"
    )
    await fireEvent.click(viewBtn)
    expect(mocks.requestLocalComputerLiveView).toHaveBeenCalledWith({
      computerId: "host:11111111-1111-4111-8111-111111111111",
      computerName: "MacBook Pro",
    })
  })

  it("stops all computers after confirmation", async () => {
    mocks.fetchDittoAPIOrThrow.mockImplementation(
      (url: string, _schema: unknown, opts?: { method?: string }) => {
        if (url.startsWith("/api/v5/computers?")) {
          return Promise.resolve(sampleComputersList())
        }
        if (url === "/api/v5/computers/stop-all" && opts?.method === "POST") {
          return Promise.resolve({
            disabledHostIds: ["11111111-1111-4111-8111-111111111111"],
            disabledCount: 1,
            cloudPaused: true,
          })
        }
        return Promise.reject(new Error(`unexpected url ${url}`))
      }
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ComputerPickerSection />
      </QueryClientProvider>
    ))

    const stopBtn = await screen.findByTestId("computer-stop-all")
    await fireEvent.click(stopBtn)

    await waitFor(() => {
      expect(mocks.confirm).toHaveBeenCalledOnce()
      expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
        "/api/v5/computers/stop-all",
        expect.anything(),
        expect.objectContaining({ method: "POST" })
      )
    })
  })

  it("shows primary default badge, resets cloud primary, and displays multi-computer task activity", async () => {
    const macId = "host:11111111-1111-4111-8111-111111111111"
    const cloudId = "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301"
    const list = sampleComputersList(macId)
    list.primaryComputerId = macId
    list.computers = list.computers.map((c) => ({
      ...c,
      isPrimary: c.id === macId,
    }))

    mocks.fetchDittoAPIOrThrow.mockImplementation(
      (url: string, _schema: unknown, opts?: { method?: string }) => {
        if (url.startsWith("/api/v5/computers?")) {
          return Promise.resolve(list)
        }
        if (url.startsWith("/api/v5/computers/actions?")) {
          if (url.includes("before=cursor-page-2")) {
            return Promise.resolve({
              actions: [
                {
                  id: "act-older-1",
                  computerId: cloudId,
                  computerName: "Cloud computer",
                  computerKind: "cloud",
                  chatId: "thread-alpha",
                  toolName: "computer_run",
                  actionClass: "act",
                  summary: "Earlier research step on Cloud computer",
                  decision: "lifecycle",
                  outcome: "succeeded",
                  startedAt: "2026-12-05T17:55:00Z",
                  createdAt: "2026-12-05T17:55:00Z",
                },
              ],
            })
          }
          return Promise.resolve({
            nextBefore: "cursor-page-2",
            actions: [
              {
                id: "act-cloud-1",
                computerId: cloudId,
                computerName: "Cloud computer",
                computerKind: "cloud",
                chatId: "thread-alpha",
                toolName: "computer_browser",
                actionClass: "observe",
                summary: "Read page in Cloud computer",
                decision: "lifecycle",
                outcome: "succeeded",
                startedAt: "2026-12-05T18:00:00Z",
                createdAt: "2026-12-05T18:00:00Z",
              },
              {
                id: "act-mac-1",
                computerId: macId,
                computerName: "MacBook Pro",
                computerKind: "local",
                chatId: "thread-alpha",
                toolName: "computer_click",
                actionClass: "act",
                summary: "Fill form on MacBook Pro",
                decision: "approved",
                outcome: "succeeded",
                startedAt: "2026-12-05T18:01:00Z",
                createdAt: "2026-12-05T18:01:00Z",
              },
            ],
          })
        }
        if (url === "/api/v5/computers/primary" && opts?.method === "PUT") {
          return Promise.resolve({
            primaryComputerId: cloudId,
            defaultComputerId: cloudId,
          })
        }
        return Promise.reject(new Error(`unexpected url ${url}`))
      }
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ComputerPickerSection />
      </QueryClientProvider>
    ))

    // Primary badge appears on MacBook Pro
    expect(
      await screen.findByTestId(
        "computer-primary-badge-11111111-1111-4111-8111-111111111111"
      )
    ).toBeVisible()

    // Expand multi-computer Task activity and load older page via nextBefore cursor
    await fireEvent.click(screen.getByTestId("computer-task-activity-toggle"))
    expect(await screen.findByText("Read page in Cloud computer")).toBeVisible()
    expect(screen.getByText("Fill form on MacBook Pro")).toBeVisible()

    const loadOlderBtn = await screen.findByTestId(
      "computer-task-activity-load-older"
    )
    await fireEvent.click(loadOlderBtn)
    expect(
      await screen.findByText("Earlier research step on Cloud computer")
    ).toBeVisible()
    expect(screen.getByText("Read page in Cloud computer")).toBeVisible()

    // Reset default back to Cloud computer
    await fireEvent.click(screen.getByTestId("computer-reset-cloud-primary"))
    await waitFor(() => {
      expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
        "/api/v5/computers/primary",
        expect.anything(),
        expect.objectContaining({
          method: "PUT",
          body: { computerId: "cloud" },
        })
      )
    })
  })
})
