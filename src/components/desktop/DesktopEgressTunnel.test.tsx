import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  DesktopEgressTunnelStatus,
  DittoDesktopEgressTunnelAPI,
} from "@/types/desktop"
import DesktopEgressTunnel from "./DesktopEgressTunnel"

function makeStatus(
  patch: Partial<DesktopEgressTunnelStatus> = {}
): DesktopEgressTunnelStatus {
  return {
    enabled: true,
    state: "connected",
    connected: true,
    activeStreams: 0,
    totalStreams: 0,
    bytesSent: 0,
    bytesReceived: 0,
    timezone: "America/New_York",
    locale: "en-US",
    platform: "macOS",
    ...patch,
  }
}

function setupBridge(initial: DesktopEgressTunnelStatus) {
  let listener: ((status: DesktopEgressTunnelStatus) => void) | undefined
  const api = {
    status: vi.fn(async () => ({ ok: true as const, value: initial })),
    setEnabled: vi.fn(async (enabled: boolean) => ({
      ok: true as const,
      value: makeStatus({
        enabled,
        state: enabled ? "connected" : "off",
        connected: enabled,
      }),
    })),
    link: vi.fn(async () => ({ ok: true as const, value: initial })),
    unlink: vi.fn(async () => ({
      ok: true as const,
      value: makeStatus({ state: "disconnected", connected: false }),
    })),
    onStatus: vi.fn((cb: (status: DesktopEgressTunnelStatus) => void) => {
      listener = cb
      return () => {
        listener = undefined
      }
    }),
  }
  window.dittoDesktop = { egressTunnel: api } as never
  return {
    api: api as unknown as DittoDesktopEgressTunnelAPI,
    push: (next: DesktopEgressTunnelStatus) => listener?.(next),
  }
}

const mount = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <DesktopEgressTunnel />
    </TranslationProvider>
  ))

describe("DesktopEgressTunnel", () => {
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
  })

  it("shows connected residential egress status and environment metadata", async () => {
    const { push } = setupBridge(makeStatus())
    mount()

    const statusEl = await screen.findByTestId("desktop-egress-tunnel-status")
    await waitFor(() => expect(statusEl.textContent).toContain("Connected"))
    expect(screen.getByText(/America\/New_York/)).toBeTruthy()

    push(makeStatus({ activeStreams: 3 }))
    await waitFor(() =>
      expect(statusEl.textContent).toContain("3 active connections")
    )
  })

  it("toggles residential egress off and displays cloud fallback note", async () => {
    const { api } = setupBridge(makeStatus())
    mount()

    const statusEl = await screen.findByTestId("desktop-egress-tunnel-status")
    await waitFor(() => expect(statusEl.textContent).toContain("Connected"))

    const toggle = screen.getByRole("switch", {
      name: /Route cloud browser through this computer/i,
    })
    fireEvent.click(toggle)

    await waitFor(() => expect(api.setEnabled).toHaveBeenCalledWith(false))
    await waitFor(() => expect(statusEl.textContent).toContain("Off"))
  })

  it("shows re-enroll and off/on toggle hint when device is revoked", async () => {
    setupBridge(
      makeStatus({
        enabled: true,
        state: "disconnected",
        connected: false,
        revoked: true,
      })
    )
    mount()

    const statusEl = await screen.findByTestId("desktop-egress-tunnel-status")
    await waitFor(() =>
      expect(statusEl.textContent).toContain(
        "Revoked — re-enroll this computer, then turn off and back on to reconnect."
      )
    )
  })
})
