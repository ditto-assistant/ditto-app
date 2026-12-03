/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import type {
  DesktopComputerPermissionsStatus,
  DittoDesktopComputerPermissionsAPI,
} from "@/types/desktop"
import DesktopComputerPermissions, {
  type DesktopComputerPermissionsProps,
} from "./DesktopComputerPermissions"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

function permStatus(
  patch: Partial<DesktopComputerPermissionsStatus> = {}
): DesktopComputerPermissionsStatus {
  return {
    supported: true,
    platform: "darwin",
    helperBundleId: "ai.heyditto.computer-use",
    helperRunning: true,
    checked: true,
    accessibility: false,
    screenRecording: false,
    checkedAt: "2026-12-03T05:00:00.000Z",
    error: null,
    ...patch,
  }
}

function bridge(initial: DesktopComputerPermissionsStatus) {
  let current = initial
  let listener: ((status: DesktopComputerPermissionsStatus) => void) | undefined
  const api = {
    status: vi.fn(async () => ({ ok: true as const, value: current })),
    check: vi.fn(async () => ({ ok: true as const, value: current })),
    openSystemSettings: vi.fn(async () => ({
      ok: true as const,
      value: current,
    })),
    restartHelper: vi.fn(async () => ({ ok: true as const, value: current })),
    revealHelper: vi.fn(async () => ({ ok: true as const, value: true })),
    onStatus: vi.fn(
      (callback: (status: DesktopComputerPermissionsStatus) => void) => {
        listener = callback
        return () => {
          listener = undefined
        }
      }
    ),
  }
  window.dittoDesktop = {
    computerPermissions: api as unknown as DittoDesktopComputerPermissionsAPI,
  } as never
  return {
    raw: api,
    setCurrent: (next: DesktopComputerPermissionsStatus) => {
      current = next
    },
    push: (next: DesktopComputerPermissionsStatus) => {
      current = next
      listener?.(next)
    },
  }
}

const mount = (props: DesktopComputerPermissionsProps = {}) =>
  render(() => (
    <TranslationProvider translations={{}}>
      <DesktopComputerPermissions {...props} />
    </TranslationProvider>
  ))

describe("DesktopComputerPermissions", () => {
  beforeEach(() => setTestFlags({}))
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
  })

  it("renders nothing outside Ditto Desktop", () => {
    setTestFlags({ local_computers: true })
    mount()
    expect(screen.queryByTestId("desktop-computer-permissions")).toBeNull()
  })

  it("renders nothing while the local_computers flag is off", async () => {
    const { raw } = bridge(permStatus())
    mount()
    await Promise.resolve()
    expect(screen.queryByTestId("desktop-computer-permissions")).toBeNull()
    expect(raw.check).not.toHaveBeenCalled()
  })

  it("shows per-permission state, explanations, macOS 15+ re-prompt note, and deep-links when local_computers is on", async () => {
    setTestFlags({ local_computers: true })
    const onPermissionsChange = vi.fn()
    const { raw, setCurrent } = bridge(
      permStatus({ accessibility: true, screenRecording: false })
    )
    mount({ onPermissionsChange })

    expect(
      await screen.findByTestId("desktop-computer-permissions")
    ).toBeTruthy()
    await waitFor(() => expect(raw.check).toHaveBeenCalledTimes(1))
    expect(
      screen.getByTestId("permission-state-accessibility").textContent
    ).toBe("Allowed")
    expect(
      screen.getByTestId("permission-state-screen-recording").textContent
    ).toBe("Not allowed")
    expect(screen.getByTestId("macos-reprompt-note").textContent).toContain(
      "macOS 15+"
    )
    expect(onPermissionsChange).toHaveBeenCalledWith(
      expect.objectContaining({ accessibility: true, screenRecording: false })
    )

    fireEvent.click(screen.getByTestId("open-settings-screen-recording"))
    await waitFor(() => {
      expect(raw.openSystemSettings).toHaveBeenCalledWith("screenRecording")
      expect(onPermissionsChange).toHaveBeenCalledTimes(2)
    })

    fireEvent.click(screen.getByTestId("open-settings-accessibility"))
    await waitFor(() => {
      expect(raw.openSystemSettings).toHaveBeenCalledWith("accessibility")
      expect(onPermissionsChange).toHaveBeenCalledTimes(3)
    })

    // Returning from System Settings triggers a live re-check on window focus.
    setCurrent(permStatus({ accessibility: true, screenRecording: true }))
    window.dispatchEvent(new Event("focus"))
    await waitFor(() =>
      expect(
        screen.getByTestId("permission-state-screen-recording").textContent
      ).toBe("Allowed")
    )
    expect(
      screen.getByTestId("desktop-computer-permissions-summary").textContent
    ).toContain("Both permissions are allowed")

    const beforeRestart = onPermissionsChange.mock.calls.length
    fireEvent.click(screen.getByTestId("restart-computer-helper"))
    await waitFor(() => {
      expect(raw.restartHelper).toHaveBeenCalledTimes(1)
      expect(onPermissionsChange).toHaveBeenCalledTimes(beforeRestart + 1)
    })

    fireEvent.click(screen.getByTestId("reveal-computer-helper"))
    await waitFor(() => expect(raw.revealHelper).toHaveBeenCalledTimes(1))
  })

  it("supports compact cockpit embedding and ignoreFeatureFlag override", async () => {
    bridge(permStatus({ accessibility: false, screenRecording: false }))
    mount({ variant: "compact", ignoreFeatureFlag: true })
    expect(
      await screen.findByTestId("desktop-computer-permissions")
    ).toBeTruthy()
    // Compact variant omits the SettingsGroup heading wrapper.
    expect(screen.queryByText("macOS Computer Use permissions")).toBeNull()
  })

  it("renders an unsupported notice on non-macOS hosts", async () => {
    setTestFlags({ local_computers: true })
    bridge(permStatus({ supported: false, platform: "win32" }))
    mount()
    expect(
      await screen.findByTestId("desktop-computer-permissions-unsupported")
    ).toBeTruthy()
  })
})
