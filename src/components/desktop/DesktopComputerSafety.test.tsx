import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import DesktopComputerSafety from "./DesktopComputerSafety"
import type { DesktopComputerLocalPolicyStatus } from "@/types/desktop"

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

function makeStatus(
  patch: Partial<DesktopComputerLocalPolicyStatus> = {}
): DesktopComputerLocalPolicyStatus {
  return {
    supported: true,
    platform: "darwin",
    hotkey: "CommandOrControl+Shift+Escape",
    hotkeyRegistered: true,
    trayActive: true,
    localStopped: false,
    localStoppedAt: null,
    localStoppedReason: null,
    deniedApps: [],
    builtinDeniedApps: [
      { id: "com.apple.keychainaccess", label: "Keychain Access" },
      { id: "com.1password.1password", label: "1Password" },
    ],
    logPath: "/tmp/computer-actions.jsonl",
    ...patch,
  }
}

describe("DesktopComputerSafety", () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).dittoDesktop
  })

  it("triggers Mac-local STOP and adds denied apps through preload bridge", async () => {
    let current = makeStatus()
    const stop = vi.fn(async () => {
      current = makeStatus({
        localStopped: true,
        localStoppedReason: "settings_stop",
      })
      return { ok: true as const, value: current }
    })
    const addDeniedApp = vi.fn(async (app: string) => {
      current = makeStatus({ deniedApps: [...current.deniedApps, app] })
      return { ok: true as const, value: current }
    })

    ;(window as unknown as Record<string, unknown>).dittoDesktop = {
      platform: "electron",
      computerLocalPolicy: {
        status: vi.fn(async () => ({ ok: true as const, value: current })),
        stop,
        resume: vi.fn(async () => ({ ok: true as const, value: makeStatus() })),
        addDeniedApp,
        removeDeniedApp: vi.fn(async () => ({
          ok: true as const,
          value: current,
        })),
        setDeniedApps: vi.fn(async () => ({
          ok: true as const,
          value: current,
        })),
        readLog: vi.fn(async () => ({ ok: true as const, value: [] })),
        onStatus: () => () => {},
      },
    }

    render(() => <DesktopComputerSafety />)
    const stopBtn = await screen.findByTestId("desktop-local-stop-button")
    fireEvent.click(stopBtn)
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByTestId("desktop-local-resume-button")
    ).toBeTruthy()

    fireEvent.click(await screen.findByTestId("desktop-computer-safety-open"))
    const input = (await screen.findByTestId(
      "desktop-denied-app-input"
    )) as HTMLInputElement
    fireEvent.input(input, { target: { value: "Signal" } })
    fireEvent.click(await screen.findByTestId("desktop-denied-app-add"))
    await waitFor(() => expect(addDeniedApp).toHaveBeenCalledWith("Signal"))
    expect(await screen.findByText("Signal")).toBeTruthy()
  })
})
