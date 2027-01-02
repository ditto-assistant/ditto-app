/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { T } from "@/i18n"
import { setTestFlags } from "@/test/featureFlags"
import type {
  DesktopIdentityStatus,
  DittoDesktopIdentityAPI,
} from "@/types/desktop"
import DesktopDevicesPanel from "./DesktopDevicesPanel"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/i18n", async (importOriginal) => {
  const i18n = await importOriginal<typeof import("@/i18n")>()
  return { ...i18n, T: vi.fn(i18n.T) }
})

const state = vi.hoisted(() => ({
  verify: vi.fn(),
  confirm: vi.fn(async () => true),
}))
vi.mock("@/api/mcpKeys", () => ({ verifyDeviceCode: state.verify }))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: state.confirm }),
}))

const SECRET = "ditto_mcp_never_rendered"

function baseStatus(
  patch: Partial<DesktopIdentityStatus> = {}
): DesktopIdentityStatus {
  return {
    account: "signed-in",
    linked: false,
    link: null,
    deviceNetworkEnabled: false,
    tailnet: { enrolled: false, servePort: 47443, peers: [], grants: [] },
    ...patch,
  }
}

function bridge(initial: DesktopIdentityStatus) {
  let status = initial
  const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value })
  const calls: string[] = []
  const api = {
    status: vi.fn(() => ok(status)),
    devicesStatus: vi.fn(() => ok({ online: false })),
    remoteStatus: vi.fn(() => ok({ running: false, available: true })),
    tailnetStatus: vi.fn(() =>
      ok({
        magicDnsName: "studio.tail0.ts.net",
        tailnetIpv4Addresses: [],
        httpsServeEnabled: null,
      })
    ),
    startLink: vi.fn(() => {
      calls.push("start")
      status = baseStatus({
        link: {
          userCode: "WXYZ-2345",
          verificationUrl: "https://assistant.heyditto.ai/device",
          intervalSeconds: 5,
          expiresAt: Date.now() + 600_000,
        },
      })
      return ok(status)
    }),
    pollLink: vi.fn(() => {
      status = baseStatus({ linked: true })
      return ok({ kind: "linked" as const })
    }),
    cancelLink: vi.fn(() => {
      calls.push("cancel")
      status = baseStatus()
      return ok(status)
    }),
    enrollTailnet: vi.fn((consent: string) => {
      calls.push(`enroll:${consent}`)
      status = baseStatus({
        linked: true,
        tailnet: { enrolled: true, servePort: 47443, peers: [], grants: [] },
      })
      return ok(status)
    }),
    unlink: vi.fn(() => {
      calls.push("unlink")
      status = baseStatus()
      return ok(status)
    }),
    onEvent: vi.fn(() => () => {}),
  }
  return { api: api as unknown as DittoDesktopIdentityAPI, calls, raw: api }
}

async function enabledButton(name: string): Promise<HTMLElement> {
  const button = await screen.findByRole("button", { name })
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
  return button
}

describe("DesktopDevicesPanel", () => {
  beforeEach(() => {
    setTestFlags({})
    vi.useFakeTimers({ shouldAdvanceTime: true })
    state.verify.mockReset()
    state.confirm.mockReset()
    state.confirm.mockResolvedValue(true)
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    delete window.dittoDesktop
  })

  it("approves the link as the signed-in account and then shows it linked", async () => {
    const { api, raw } = bridge(baseStatus())
    window.dittoDesktop = { identity: api } as never
    state.verify.mockResolvedValue({ ok: { success: true, message: "" } })
    render(() => <DesktopDevicesPanel />)
    fireEvent.click(await enabledButton("Link this computer"))
    await waitFor(() =>
      expect(state.verify).toHaveBeenCalledWith("WXYZ-2345", {
        confirmedIntent: "login",
      })
    )
    expect(await screen.findByText("WXYZ-2345")).toBeTruthy()
    await vi.advanceTimersByTimeAsync(5_100)
    await screen.findByTestId("desktop-linked")
    expect(raw.pollLink).toHaveBeenCalled()
    expect(document.body.textContent).not.toContain(SECRET)
  })

  it("cancels the pending link when in-app approval fails", async () => {
    const { api, calls } = bridge(baseStatus())
    window.dittoDesktop = { identity: api } as never
    state.verify.mockResolvedValue({ err: new Error("no") })
    render(() => <DesktopDevicesPanel />)
    fireEvent.click(await enabledButton("Link this computer"))
    await waitFor(() => expect(calls).toEqual(["start", "cancel"]))
    expect(await screen.findByRole("alert")).toBeTruthy()
  })

  it("asks before sharing on the tailnet and passes the explicit consent", async () => {
    const { api, calls } = bridge(baseStatus({ linked: true }))
    window.dittoDesktop = { identity: api } as never
    state.confirm.mockResolvedValueOnce(false)
    render(() => <DesktopDevicesPanel />)
    const share = await screen.findByRole("button", {
      name: "Share this computer on my tailnet",
    })
    await waitFor(() => expect(share.hasAttribute("disabled")).toBe(false))
    fireEvent.click(share)
    await waitFor(() => expect(state.confirm).toHaveBeenCalledTimes(1))
    expect(calls).toEqual([])
    fireEvent.click(share)
    await waitFor(() =>
      expect(calls).toEqual(["enroll:publish-this-computer-on-my-tailnet"])
    )
    expect(
      await screen.findByRole("button", { name: "Make a pairing link" })
    ).toBeTruthy()
  })

  it("unlinks only after confirmation", async () => {
    const { api, calls } = bridge(baseStatus({ linked: true }))
    window.dittoDesktop = { identity: api } as never
    render(() => <DesktopDevicesPanel />)
    fireEvent.click(await screen.findByRole("button", { name: "Unlink" }))
    await waitFor(() => expect(calls).toEqual(["unlink"]))
    expect(
      await screen.findByRole("button", { name: "Link this computer" })
    ).toBeTruthy()
  })

  // Production Solid throws NoOwnerError when a click handler renders <T>, so
  // these buttons did nothing. Dev Solid stays quiet: assert on <T> instead.
  it.each(["Unlink", "Share this computer on my tailnet"])(
    "%s asks without rendering components in the click",
    async (name) => {
      const { api } = bridge(baseStatus({ linked: true }))
      window.dittoDesktop = { identity: api } as never
      state.confirm.mockResolvedValue(false)
      render(() => <DesktopDevicesPanel />)
      const button = await screen.findByRole("button", { name })
      await waitFor(() => expect(button).toBeEnabled())
      vi.mocked(T).mockClear()
      fireEvent.click(button)
      expect(T).not.toHaveBeenCalled()
      expect(state.confirm).toHaveBeenCalledOnce()
    }
  )

  it("renders nothing outside the desktop shell", () => {
    const { container } = render(() => <DesktopDevicesPanel />)
    expect(container.textContent).toBe("")
  })

  it("hides local computer enrollment until local_computers is enabled and shows code when started", async () => {
    const { api } = bridge(baseStatus({ linked: true }))
    const apiWithEnroll = {
      ...api,
      deviceKeyStatus: vi.fn(async () => ({
        ok: true as const,
        value: {
          hasKey: false,
          deviceId: "dev-1",
          alg: null,
          storage: null,
          fingerprint: null,
          secureEnclaveAvailable: false,
        },
      })),
      startDeviceEnrollment: vi.fn(async () => ({
        ok: true as const,
        value: {
          status: "pending" as const,
          enrollment: {
            id: "enr-1",
            code: "482910",
            status: "pending" as const,
            keyAlg: "ed25519",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            deviceName: "Peyton's MacBook",
            keyFingerprint: "sha256:abcdef123456",
          },
        },
      })),
      pollDeviceEnrollment: vi.fn(async () => ({
        ok: true as const,
        value: {
          enrollment: {
            id: "enr-1",
            status: "pending" as const,
            deviceName: "Peyton's MacBook",
            keyFingerprint: "sha256:abcdef123456",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        },
      })),
    } as unknown as DittoDesktopIdentityAPI
    window.dittoDesktop = { identity: apiWithEnroll } as never

    render(() => <DesktopDevicesPanel />)
    await screen.findByTestId("desktop-linked")
    expect(screen.queryByTestId("desktop-local-computer-enrollment")).toBeNull()

    cleanup()
    setTestFlags({ local_computers: true })
    render(() => <DesktopDevicesPanel />)
    await screen.findByTestId("desktop-local-computer-enrollment")
    fireEvent.click(await enabledButton("Enroll this computer"))
    expect(await screen.findByText("482910")).toBeTruthy()
  })
})
