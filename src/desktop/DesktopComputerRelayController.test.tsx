import { render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopComputerRelayStatus,
  DittoDesktopComputerRelayAPI,
} from "@/types/desktop"

const [mockUser, setMockUser] = createSignal<{
  uid: string
  getIdToken: () => Promise<string>
} | null>(null)
const [mockFlag, setMockFlag] = createSignal(false)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mockUser }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) =>
    key === "local_computers" ? mockFlag : () => false,
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.heyditto.ai",
}))

import DesktopComputerRelayController from "./DesktopComputerRelayController"

function makeMockRelayApi() {
  let listener: ((status: DesktopComputerRelayStatus) => void) | null = null
  const api: DittoDesktopComputerRelayAPI = {
    status: vi.fn().mockResolvedValue({
      ok: true,
      value: {
        seq: 1,
        state: "disconnected",
        connected: false,
        enabled: true,
        localStopped: false,
        leaseID: "",
        hostId: "",
        computerId: "",
        deviceId: "dev-1",
        detail: "disconnected",
      },
    }),
    link: vi.fn().mockResolvedValue({
      ok: true,
      value: {
        seq: 2,
        state: "connected",
        connected: true,
        enabled: true,
        localStopped: false,
        leaseID: "lease-1",
        hostId: "11111111-1111-1111-1111-111111111111",
        computerId: "host:11111111-1111-1111-1111-111111111111",
        deviceId: "dev-1",
        detail: "connected",
      },
    }),
    unlink: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
    onStatus: vi.fn((cb) => {
      listener = cb
      return () => {
        listener = null
      }
    }),
  }
  return {
    api,
    emit(st: DesktopComputerRelayStatus) {
      listener?.(st)
    },
  }
}

describe("DesktopComputerRelayController", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setMockUser(null)
    setMockFlag(false)
  })

  afterEach(() => {
    vi.useRealTimers()
    delete window.dittoDesktop
  })

  it("does not link while local_computers flag is off", async () => {
    const { api } = makeMockRelayApi()
    window.dittoDesktop = {
      platform: "electron",
      computerRelay: api,
    } as never
    setMockUser({
      uid: "u-1",
      getIdToken: vi.fn().mockResolvedValue("token-12345678901234567890"),
    })
    setMockFlag(false)

    render(() => <DesktopComputerRelayController />)
    await Promise.resolve()

    expect(api.link).not.toHaveBeenCalled()
    expect(api.unlink).toHaveBeenCalled()
  })

  it("links when local_computers is on and unlinks on sign-out", async () => {
    const { api } = makeMockRelayApi()
    window.dittoDesktop = {
      platform: "electron",
      computerRelay: api,
    } as never
    setMockFlag(true)
    setMockUser({
      uid: "u-1",
      getIdToken: vi.fn().mockResolvedValue("token-12345678901234567890"),
    })

    render(() => <DesktopComputerRelayController />)
    await Promise.resolve()
    await Promise.resolve()

    expect(api.link).toHaveBeenCalledWith(
      "u-1",
      "token-12345678901234567890",
      "https://api.heyditto.ai"
    )

    setMockUser(null)
    await Promise.resolve()
    expect(api.unlink).toHaveBeenCalled()
  })

  it("syncs localBrowser availability with local_computers flag and sign-out", async () => {
    const { api } = makeMockRelayApi()
    const setAvailable = vi.fn().mockResolvedValue({ ok: true, value: true })
    window.dittoDesktop = {
      platform: "electron",
      computerRelay: api,
      localBrowser: { setAvailable },
    } as never
    setMockFlag(false)
    setMockUser({
      uid: "u-1",
      getIdToken: vi.fn().mockResolvedValue("token-12345678901234567890"),
    })

    render(() => <DesktopComputerRelayController />)
    await Promise.resolve()
    expect(setAvailable).toHaveBeenLastCalledWith(false)

    setMockFlag(true)
    await Promise.resolve()
    expect(setAvailable).toHaveBeenLastCalledWith(true)

    setMockUser(null)
    await Promise.resolve()
    expect(setAvailable).toHaveBeenLastCalledWith(false)
  })

  it("answers a token request with a fresh ID token for the same account", async () => {
    const { api } = makeMockRelayApi()
    let request: ((requestId: string) => void) | null = null
    api.onTokenRequest = vi.fn((cb) => {
      request = cb
      return () => {
        request = null
      }
    })
    api.provideToken = vi.fn().mockResolvedValue({ ok: true })
    window.dittoDesktop = {
      platform: "electron",
      computerRelay: api,
    } as never
    setMockFlag(true)
    const getIdToken = vi
      .fn()
      .mockResolvedValueOnce("token-link-1234567890123456")
      .mockResolvedValue("token-fresh-123456789012345")
    setMockUser({ uid: "u-1", getIdToken })

    render(() => <DesktopComputerRelayController />)
    await Promise.resolve()
    await Promise.resolve()
    expect(request).not.toBeNull()

    request!("req-1")
    await Promise.resolve()
    await Promise.resolve()
    expect(api.provideToken).toHaveBeenCalledWith(
      "req-1",
      "u-1",
      "token-fresh-123456789012345",
      "https://api.heyditto.ai"
    )

    // Signing out stops answering.
    setMockUser(null)
    await Promise.resolve()
    expect(request).toBeNull()
  })

  it("stops answering token requests after a terminal relay state", async () => {
    const { api, emit } = makeMockRelayApi()
    let request: ((requestId: string) => void) | null = null
    api.onTokenRequest = vi.fn((cb) => {
      request = cb
      return () => {
        request = null
      }
    })
    api.provideToken = vi.fn().mockResolvedValue({ ok: true })
    window.dittoDesktop = {
      platform: "electron",
      computerRelay: api,
    } as never
    setMockFlag(true)
    let resolveSlow: ((token: string) => void) | null = null
    const getIdToken = vi
      .fn()
      .mockResolvedValueOnce("token-link-1234567890123456")
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveSlow = resolve
          })
      )
      .mockResolvedValue("token-fresh-123456789012345")
    setMockUser({ uid: "u-1", getIdToken })

    render(() => <DesktopComputerRelayController />)
    await Promise.resolve()
    await Promise.resolve()
    expect(request).not.toBeNull()

    // A fetch in flight when the relay is revoked must not be delivered.
    request!("req-inflight")
    await Promise.resolve()
    expect(resolveSlow).not.toBeNull()
    const revoked: DesktopComputerRelayStatus = {
      seq: 3,
      state: "off",
      connected: false,
      enabled: false,
      localStopped: false,
      leaseID: "",
      hostId: "",
      computerId: "",
      deviceId: "dev-1",
      detail: "revoked",
      revoked: true,
    }
    emit(revoked)
    resolveSlow!("token-slow-1234567890123456")
    await Promise.resolve()
    await Promise.resolve()

    // A request arriving after revocation is ignored without fetching.
    const callsBefore = getIdToken.mock.calls.length
    request!("req-after")
    await Promise.resolve()
    await Promise.resolve()
    expect(getIdToken.mock.calls.length).toBe(callsBefore)
    expect(api.provideToken).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    "reconciles a resume before a stopped link reply (revoked=%s)",
    async (revoked) => {
      const { api } = makeMockRelayApi()
      const onStatus = vi.fn()
      window.dittoDesktop = {
        platform: "electron",
        computerRelay: api,
        computerLocalPolicy: { onStatus },
      } as never
      setMockFlag(true)
      setMockUser({
        uid: "u-1",
        getIdToken: vi.fn().mockResolvedValue("token-12345678901234567890"),
      })
      const reply =
        Promise.withResolvers<Awaited<ReturnType<typeof api.link>>>()
      vi.mocked(api.link).mockReturnValueOnce(reply.promise)
      render(() => <DesktopComputerRelayController />)
      await vi.advanceTimersByTimeAsync(0)
      expect(api.link).toHaveBeenCalledTimes(1)
      const policy = onStatus.mock.calls[0]![0]
      policy({ localStopped: true })
      policy({ localStopped: false })
      reply.resolve({
        ok: true,
        value: {
          seq: 1,
          state: "off",
          connected: false,
          enabled: false,
          localStopped: true,
          leaseID: "",
          hostId: "",
          computerId: "",
          deviceId: "dev-1",
          detail: "stopped",
          revoked,
        },
      })
      await vi.advanceTimersByTimeAsync(2_000)
      expect(api.link).toHaveBeenCalledTimes(revoked ? 1 : 2)
    }
  )

  it.each([false, true])(
    "only retries a local stop after resume (revoked=%s)",
    async (revoked) => {
      const { api, emit } = makeMockRelayApi()
      const onStatus = vi.fn()
      window.dittoDesktop = {
        platform: "electron",
        computerRelay: api,
        computerLocalPolicy: { onStatus },
      } as never
      setMockFlag(true)
      setMockUser({
        uid: "u-1",
        getIdToken: vi.fn().mockResolvedValue("token-12345678901234567890"),
      })
      render(() => <DesktopComputerRelayController />)
      await vi.advanceTimersByTimeAsync(0)
      emit({
        seq: 3,
        state: "off",
        connected: false,
        enabled: false,
        localStopped: true,
        leaseID: "",
        hostId: "",
        computerId: "",
        deviceId: "dev-1",
        detail: "stopped",
        revoked,
      })
      const policy = onStatus.mock.calls[0]![0]
      policy({ localStopped: true })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(api.link).toHaveBeenCalledTimes(1)
      policy({ localStopped: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(api.link).toHaveBeenCalledTimes(revoked ? 1 : 2)
    }
  )

  it("stops reconnecting when revoked or local-stopped", async () => {
    const { api, emit } = makeMockRelayApi()
    window.dittoDesktop = {
      platform: "electron",
      computerRelay: api,
    } as never
    setMockFlag(true)
    setMockUser({
      uid: "u-1",
      getIdToken: vi.fn().mockResolvedValue("token-12345678901234567890"),
    })

    render(() => <DesktopComputerRelayController />)
    await Promise.resolve()
    await Promise.resolve()
    expect(api.link).toHaveBeenCalledTimes(1)

    emit({
      seq: 3,
      state: "off",
      connected: false,
      enabled: false,
      localStopped: false,
      leaseID: "",
      hostId: "",
      computerId: "",
      deviceId: "dev-1",
      detail: "revoked",
      revoked: true,
    })

    await vi.advanceTimersByTimeAsync(120_000)
    expect(api.link).toHaveBeenCalledTimes(1)
  })

  it("stays paused while suspended and stops retrying on unauthorized IPC failure", async () => {
    const { api, emit } = makeMockRelayApi()
    window.dittoDesktop = {
      platform: "electron",
      computerRelay: api,
    } as never
    setMockFlag(true)
    setMockUser({
      uid: "u-1",
      getIdToken: vi.fn().mockResolvedValue("token-12345678901234567890"),
    })

    render(() => <DesktopComputerRelayController />)
    await Promise.resolve()
    await Promise.resolve()
    expect(api.link).toHaveBeenCalledTimes(1)

    emit({
      seq: 3,
      state: "off",
      connected: false,
      enabled: true,
      localStopped: false,
      suspended: true,
      leaseID: "",
      hostId: "",
      computerId: "",
      deviceId: "dev-1",
      detail: "Mac is asleep or locked; computer relay paused.",
    })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(api.link).toHaveBeenCalledTimes(1)

    // Once resumed (suspended=false) and disconnected, reconnect resumes;
    // a hard IPC unauthorized response blocks further retries.
    ;(api.link as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      code: "unauthorized",
    })
    emit({
      seq: 4,
      state: "disconnected",
      connected: false,
      enabled: true,
      localStopped: false,
      suspended: false,
      leaseID: "",
      hostId: "",
      computerId: "",
      deviceId: "dev-1",
      detail: "disconnected",
    })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.link).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(api.link).toHaveBeenCalledTimes(2)
  })
})
