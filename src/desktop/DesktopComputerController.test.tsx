import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LiveModeState, PendingApproval } from "@/contexts/LiveModeContext"
import type {
  DesktopComputerLiveEvent,
  DittoDesktopComputerLiveAPI,
} from "@/types/desktop"
import { desktopOverlayOpen, setDesktopOverlayOpen } from "./liveLauncherState"

const [signedIn, setSignedIn] = createSignal(true)
const [active, setActive] = createSignal(false)
const [state, setState] = createSignal<LiveModeState>("listening")
const [pendingApproval, setPendingApproval] =
  createSignal<PendingApproval | null>(null)

const mocks = vi.hoisted(() => ({
  respondToApproval: vi.fn(),
  toggleMute: vi.fn(),
  stopLiveMode: vi.fn(),
  startLiveMode: vi.fn(async () => {}),
  restartLiveMode: vi.fn(async () => {}),
  toggleDesktopComputer: vi.fn(async () => {}),
  toggleCamera: vi.fn(),
  returnToCall: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () =>
      signedIn() ? { uid: "u1", getIdToken: async () => "token" } : null,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => [],
    sidebarAgents: () => [],
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/components/live/LiveModeDock", () => ({
  useLiveAgentLabel: () => () => "Ditto",
  useLiveOrbStatus: () => () => "Listening...",
  useLiveSessionCaption: () => () => null,
  useReturnToLiveCall: () => mocks.returnToCall,
}))

vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: active,
    mode: () => "live" as const,
    state,
    callThreadId: () => null,
    callGraph: () => ({ alias: "main", kgID: "" }),
    callStartedAt: () => Date.now() - 1000,
    isMuted: () => false,
    amplitude: () => 0,
    speechAmplitude: () => 0,
    cameraOn: () => false,
    cameraAvailable: () => false,
    desktopAvailable: () => true,
    desktopComputerEnabled: () => false,
    desktopComputerActive: () => false,
    desktopActing: () => false,
    pendingApproval,
    respondToApproval: mocks.respondToApproval,
    toggleMute: mocks.toggleMute,
    stopLiveMode: mocks.stopLiveMode,
    startLiveMode: mocks.startLiveMode,
    restartLiveMode: mocks.restartLiveMode,
    toggleDesktopComputer: mocks.toggleDesktopComputer,
    toggleCamera: mocks.toggleCamera,
  }),
}))

import DesktopComputerController from "./DesktopComputerController"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function installDesktopBridge(
  overrides: Partial<DittoDesktopComputerLiveAPI> = {}
) {
  const listeners = new Set<(event: DesktopComputerLiveEvent) => void>()
  const overlayOpen = vi.fn(async () => ({ ok: true as const, value: true }))
  const overlayClose = vi.fn(async () => ({ ok: true as const, value: true }))
  const overlayUpdate = vi.fn(async () => ({ ok: true as const, value: true }))
  const bridge = {
    status: async () => ({
      ok: true as const,
      value: {
        available: true,
        computer: {
          enabled: false,
          running: false,
          accessibility: false,
          screenRecording: false,
        },
        live: { active: false },
      },
    }),
    setAvailable: vi.fn(async () => ({
      ok: true as const,
      value: {} as never,
    })),
    setSignedIn: vi.fn(async () => ({ ok: true as const, value: true })),
    openSetup: vi.fn(async () => ({ ok: true as const, value: true })),
    revoke: vi.fn(async () => ({ ok: true as const, value: {} as never })),
    liveToggle: vi.fn(async () => ({ ok: true as const, value: false })),
    liveStatus: vi.fn(async () => ({
      ok: true as const,
      value: { active: false },
    })),
    liveStop: vi.fn(async () => ({ ok: true as const, value: true })),
    liveTokenReply: vi.fn(async () => ({ ok: true as const, value: true })),
    overlayOpen,
    overlayClose,
    overlayUpdate,
    focusMainWindow: vi.fn(async () => ({ ok: true as const, value: true })),
    liveClientContext: vi.fn(),
    onEvent: (fn: (event: DesktopComputerLiveEvent) => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    ...overrides,
  } as unknown as DittoDesktopComputerLiveAPI

  window.dittoDesktop = {
    platform: "electron",
    computerLive: bridge,
    clearAuthSession: async () => ({ ok: true }),
    openExternal: async () => ({ ok: true }),
    persistWindowStateForSmoke: async () => ({ ok: true }),
    onCommand: () => () => {},
  }

  return {
    bridge,
    overlayOpen,
    overlayClose,
    overlayUpdate,
    emit: (event: DesktopComputerLiveEvent) => {
      for (const listener of listeners) listener(event)
    },
  }
}

describe("DesktopComputerController", () => {
  const prevDesktop = window.dittoDesktop

  beforeEach(() => {
    setSignedIn(true)
    setActive(false)
    setState("listening")
    setPendingApproval(null)
    setDesktopOverlayOpen(false)
    flush()
    Object.values(mocks).forEach((fn) => fn.mockClear())
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    window.dittoDesktop = prevDesktop
    setDesktopOverlayOpen(false)
    flush()
  })

  it("tells main which account is signed in, so Computer Use can come back on", async () => {
    const { bridge } = installDesktopBridge()
    render(() => <DesktopComputerController />)
    flush()
    expect(bridge.setSignedIn).toHaveBeenLastCalledWith(true, "u1")
    setSignedIn(false)
    flush()
    expect(bridge.setSignedIn).toHaveBeenLastCalledWith(false, undefined)
  })

  it("keeps retrying overlayOpen at the final interval while Live remains active and stops when inactive", async () => {
    vi.useFakeTimers()
    let calls = 0
    const { overlayOpen, overlayUpdate } = installDesktopBridge({
      overlayOpen: vi.fn(async () => {
        calls += 1
        // Fail initial + all 3 initial backoff steps (500 + 1500 + 3000 = 5000ms),
        // then succeed on the 5th attempt (after another 3000ms).
        if (calls <= 4) throw new Error("transient IPC failure")
        return { ok: true as const, value: true }
      }),
    })

    render(() => <DesktopComputerController />)
    setActive(true)
    flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toBe(1)
    expect(desktopOverlayOpen()).toBe(false)

    // Exhaust the initial [500, 1500, 3000]ms sequence -> calls 2, 3, 4 fail.
    await vi.advanceTimersByTimeAsync(500 + 1500 + 3000)
    flush()
    expect(calls).toBe(4)
    expect(desktopOverlayOpen()).toBe(false)

    // Continues retrying at the final 3000ms interval and opens when host recovers.
    await vi.advanceTimersByTimeAsync(3000)
    flush()
    expect(calls).toBe(5)
    expect(desktopOverlayOpen()).toBe(true)
    expect(overlayUpdate).toHaveBeenCalled()

    // A rejected open stops retrying once Live ends.
    overlayOpen.mockRejectedValue(new Error("still failing"))
    setActive(false)
    flush()
    setActive(true)
    flush()
    await Promise.resolve()
    setActive(false)
    flush()
    const countAfterStop = overlayOpen.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(overlayOpen.mock.calls.length).toBe(countAfterStop)
  })

  it("does not close the overlay when a stale overlayOpen resolves after a newer wanted=true run starts", async () => {
    const first = deferred<{ ok: true; value: boolean }>()
    const second = deferred<{ ok: true; value: boolean }>()
    let call = 0
    const { overlayClose } = installDesktopBridge({
      overlayOpen: vi.fn(() => {
        call += 1
        return call === 1 ? first.promise : second.promise
      }),
    })

    render(() => <DesktopComputerController />)
    setActive(true)
    flush()
    setActive(false)
    flush()
    overlayClose.mockClear()
    setActive(true)
    flush()

    // Older open resolves after the newer wanted=true run has already started.
    first.resolve({ ok: true, value: true })
    await Promise.resolve()
    await Promise.resolve()
    expect(overlayClose).not.toHaveBeenCalled()

    second.resolve({ ok: true, value: true })
    await Promise.resolve()
    await Promise.resolve()
    flush()
    expect(desktopOverlayOpen()).toBe(true)
  })

  it("only forwards approve/decline overlay actions when approvalId matches the active pendingApproval", () => {
    const { emit } = installDesktopBridge()
    render(() => <DesktopComputerController />)

    setPendingApproval({
      id: "approval-2",
      name: "send_email",
      args: {},
    })
    flush()

    // Missing or stale approval IDs are ignored.
    emit({ type: "overlay-action", action: "approve" })
    emit({
      type: "overlay-action",
      action: "approve",
      approvalId: "approval-1",
    })
    emit({
      type: "overlay-action",
      action: "decline",
      approvalId: "approval-1",
    })
    expect(mocks.respondToApproval).not.toHaveBeenCalled()

    // Matching approvalId goes through.
    emit({
      type: "overlay-action",
      action: "approve",
      approvalId: "approval-2",
    })
    expect(mocks.respondToApproval).toHaveBeenCalledExactlyOnceWith(true)
  })
})
