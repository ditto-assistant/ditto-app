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
import { ComputerHeaderPicker } from "./ComputerHeaderPicker"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn(),
  requestBrowser: vi.fn(),
  requestLocalComputerLiveView: vi.fn(),
  setBrowserMinimized: vi.fn(),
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
  requestBrowser: (...args: unknown[]) => mocks.requestBrowser(...args),
  requestedLocalComputer: () => undefined,
  requestLocalComputerLiveView: (...args: unknown[]) =>
    mocks.requestLocalComputerLiveView(...args),
  setBrowserMinimized: (...args: unknown[]) =>
    mocks.setBrowserMinimized(...args),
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

describe("ComputerHeaderPicker", () => {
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
  })

  it("passes list-level primaryComputerId into ComputerSettingsDialog so disabled primary Macs can be unset", async () => {
    const cloudId = "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301"
    const macId = "host:22222222-2222-4222-8222-222222222222"

    const list: ComputersList = {
      threadId: "thread-alpha",
      kgId: "",
      selectedComputerId: cloudId,
      primaryComputerId: macId,
      defaultComputerId: cloudId,
      computers: [
        {
          id: cloudId,
          kind: "cloud",
          name: "Cloud computer",
          displayName: "Cloud computer",
          platform: "linux",
          presence: "running",
          online: true,
          enabled: true,
          selected: true,
          capabilities: {
            screen: true,
            input: true,
            browserCdp: true,
            shell: true,
          },
        },
        {
          id: macId,
          hostId: "22222222-2222-4222-8222-222222222222",
          kind: "local",
          name: "Studio Mac",
          displayName: "Studio Mac",
          platform: "darwin",
          presence: "disabled",
          online: true,
          enabled: false,
          selected: false,
          // Deliberately omit per-item `isPrimary` so only list-level
          // `primaryComputerId` identifies this computer as the default.
          capabilities: {
            screen: true,
            input: true,
            browserCdp: false,
            shell: false,
          },
        },
      ],
    }

    mocks.fetchDittoAPIOrThrow.mockImplementation((url: string) => {
      if (url.startsWith("/api/v5/computers?")) {
        return Promise.resolve(list)
      }
      if (url.includes("/grants")) return Promise.resolve({ grants: [] })
      if (url.includes("/actions")) return Promise.resolve({ actions: [] })
      return Promise.reject(new Error(`unexpected url ${url}`))
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ComputerHeaderPicker />
      </QueryClientProvider>
    ))

    const trigger = await screen.findByTestId("browser-computer-picker")
    await waitFor(() => expect(trigger).toHaveTextContent("Cloud computer"))
    fireEvent.click(trigger)

    const settingsBtn = await screen.findByRole("button", {
      name: "Settings for Studio Mac",
    })
    fireEvent.click(settingsBtn)

    const primarySwitch = (await screen.findByRole("switch", {
      name: "Default computer",
    })) as HTMLInputElement
    expect(primarySwitch.checked).toBe(true)
    expect(primarySwitch.disabled).toBe(false)
  })

  it("does not start a local live view if local_computers is disabled while selection mutation is pending", async () => {
    const cloudId = "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301"
    const macId = "host:11111111-1111-4111-8111-111111111111"

    const list: ComputersList = {
      threadId: "thread-alpha",
      kgId: "",
      selectedComputerId: cloudId,
      primaryComputerId: cloudId,
      defaultComputerId: cloudId,
      computers: [
        {
          id: cloudId,
          kind: "cloud",
          name: "Cloud computer",
          displayName: "Cloud computer",
          platform: "linux",
          presence: "running",
          online: true,
          enabled: true,
          selected: true,
          capabilities: {
            screen: true,
            input: true,
            browserCdp: true,
            shell: true,
          },
        },
        {
          id: macId,
          hostId: "11111111-1111-4111-8111-111111111111",
          kind: "local",
          name: "MacBook Pro",
          displayName: "MacBook Pro",
          platform: "darwin",
          presence: "online",
          online: true,
          enabled: true,
          selected: false,
          capabilities: {
            screen: true,
            input: true,
            browserCdp: true,
            shell: false,
          },
        },
      ],
    }

    let resolveSelection!: (value: {
      threadId: string
      kgId: string
      selectedComputerId: string
      defaultComputerId: string
    }) => void

    mocks.fetchDittoAPIOrThrow.mockImplementation(
      (url: string, _schema: unknown, opts?: { method?: string }) => {
        if (url.startsWith("/api/v5/computers?")) {
          return Promise.resolve(list)
        }
        if (url === "/api/v5/computers/selection" && opts?.method === "PUT") {
          return new Promise((resolve) => {
            resolveSelection = resolve
          })
        }
        return Promise.reject(new Error(`unexpected url ${url}`))
      }
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ComputerHeaderPicker />
      </QueryClientProvider>
    ))

    const trigger = await screen.findByTestId("browser-computer-picker")
    await waitFor(() => expect(trigger).toHaveTextContent("Cloud computer"))
    fireEvent.click(trigger)

    const macBtn = await screen.findByRole("button", { name: /^MacBook Pro/ })
    fireEvent.click(macBtn)

    await waitFor(() => expect(resolveSelection).toBeDefined())

    // Disable local_computers while the selection mutation is still in flight.
    queryClient.setQueryData(["features", "user-1"], {
      features: { local_computers: false },
    })

    resolveSelection({
      threadId: "thread-alpha",
      kgId: "",
      selectedComputerId: macId,
      defaultComputerId: cloudId,
    })

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled())
    expect(mocks.requestLocalComputerLiveView).not.toHaveBeenCalled()
  })

  it("starts a local live view after selection when local_computers remains enabled", async () => {
    const cloudId = "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301"
    const macId = "host:11111111-1111-4111-8111-111111111111"

    const list: ComputersList = {
      threadId: "thread-alpha",
      kgId: "",
      selectedComputerId: cloudId,
      primaryComputerId: cloudId,
      defaultComputerId: cloudId,
      computers: [
        {
          id: cloudId,
          kind: "cloud",
          name: "Cloud computer",
          displayName: "Cloud computer",
          platform: "linux",
          presence: "running",
          online: true,
          enabled: true,
          selected: true,
          capabilities: {
            screen: true,
            input: true,
            browserCdp: true,
            shell: true,
          },
        },
        {
          id: macId,
          hostId: "11111111-1111-4111-8111-111111111111",
          kind: "local",
          name: "MacBook Pro",
          displayName: "MacBook Pro",
          platform: "darwin",
          presence: "online",
          online: true,
          enabled: true,
          selected: false,
          capabilities: {
            screen: true,
            input: true,
            browserCdp: true,
            shell: false,
          },
        },
      ],
    }

    mocks.fetchDittoAPIOrThrow.mockImplementation(
      (url: string, _schema: unknown, opts?: { method?: string }) => {
        if (url.startsWith("/api/v5/computers?")) {
          return Promise.resolve(list)
        }
        if (url === "/api/v5/computers/selection" && opts?.method === "PUT") {
          return Promise.resolve({
            threadId: "thread-alpha",
            kgId: "",
            selectedComputerId: macId,
            defaultComputerId: cloudId,
          })
        }
        return Promise.reject(new Error(`unexpected url ${url}`))
      }
    )

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ComputerHeaderPicker />
      </QueryClientProvider>
    ))

    const trigger = await screen.findByTestId("browser-computer-picker")
    await waitFor(() => expect(trigger).toHaveTextContent("Cloud computer"))
    fireEvent.click(trigger)

    const macBtn = await screen.findByRole("button", { name: /^MacBook Pro/ })
    fireEvent.click(macBtn)

    await waitFor(() =>
      expect(mocks.requestLocalComputerLiveView).toHaveBeenCalledWith({
        computerId: macId,
        computerName: "MacBook Pro",
      })
    )
  })
})
