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
    setAvailable: vi.fn(async (available: boolean) => ({
      ok: true as const,
      value: available,
    })),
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

/** The page shows one row; its details open in a drawer. */
const openDetails = () =>
  fireEvent.click(screen.getByTestId("desktop-computer-permissions-open"))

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
    openDetails()

    expect(
      await screen.findByTestId("desktop-computer-permissions")
    ).toBeTruthy()
    await waitFor(() => expect(raw.check).toHaveBeenCalledTimes(1))
    expect(
      (await screen.findByTestId("permission-state-accessibility")).textContent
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

    const instructions = screen.getByTestId(
      "desktop-computer-permissions-summary"
    ).textContent
    expect(instructions).toContain("Turn on Ditto Computer Use in both lists")
    expect(instructions).toContain(
      "If you also see Ditto, leave that row unchanged"
    )
    expect(instructions).toContain("floating panel")
    fireEvent.click(
      screen.getByRole("button", { name: "Open Screen Recording settings" })
    )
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
    openDetails()
    expect(
      await screen.findByTestId("desktop-computer-permissions-unsupported")
    ).toBeTruthy()
  })

  it("subscribes to live status events and unsubscribes on unmount", async () => {
    setTestFlags({ local_computers: true })
    const unsubscribe = vi.fn()
    const { raw, push } = bridge(
      permStatus({ accessibility: false, screenRecording: false })
    )
    const baseOnStatus = raw.onStatus
    raw.onStatus = vi.fn((cb) => {
      const inner = baseOnStatus(cb)
      return () => {
        unsubscribe()
        inner()
      }
    })
    const { unmount } = mount()
    openDetails()
    expect(
      await screen.findByTestId("desktop-computer-permissions")
    ).toBeTruthy()
    await waitFor(() => expect(raw.onStatus).toHaveBeenCalledTimes(1))

    push(permStatus({ accessibility: true, screenRecording: true }))
    await waitFor(() =>
      expect(
        screen.getByTestId("permission-state-screen-recording").textContent
      ).toBe("Allowed")
    )

    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it("queues a manual check when a silent focus poll is already in flight", async () => {
    setTestFlags({ local_computers: true })
    const { raw } = bridge(
      permStatus({ accessibility: false, screenRecording: false })
    )
    let resolveSilent:
      | ((value: { ok: true; value: DesktopComputerPermissionsStatus }) => void)
      | undefined
    let calls = 0
    raw.check = vi.fn(() => {
      calls += 1
      if (calls === 1) {
        return Promise.resolve({
          ok: true as const,
          value: permStatus({ accessibility: false, screenRecording: false }),
        })
      }
      if (calls === 2) {
        return new Promise((resolve) => {
          resolveSilent = resolve
        })
      }
      return Promise.resolve({
        ok: true as const,
        value: permStatus({ accessibility: true, screenRecording: true }),
      })
    })
    mount()
    openDetails()
    expect(
      await screen.findByTestId("desktop-computer-permissions")
    ).toBeTruthy()
    await waitFor(() => expect(raw.check).toHaveBeenCalledTimes(1))

    // Start a silent focus poll and click "Check again" while it is in flight.
    window.dispatchEvent(new Event("focus"))
    await waitFor(() => expect(raw.check).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByTestId("recheck-computer-permissions"))

    resolveSilent?.({
      ok: true,
      value: permStatus({ accessibility: false, screenRecording: false }),
    })
    await waitFor(() => expect(raw.check).toHaveBeenCalledTimes(3))
    await waitFor(() =>
      expect(
        screen.getByTestId("permission-state-screen-recording").textContent
      ).toBe("Allowed")
    )
  })

  it("still runs the initial permission check if setAvailable rejects", async () => {
    setTestFlags({ local_computers: true })
    const { raw } = bridge(
      permStatus({ accessibility: true, screenRecording: false })
    )
    raw.setAvailable = vi.fn(() => Promise.reject(new Error("no handler")))
    const { unmount } = mount()
    openDetails()
    expect(
      (await screen.findByTestId("permission-state-accessibility")).textContent
    ).toBe("Allowed")
    expect(raw.check).toHaveBeenCalledTimes(1)
    unmount()
  })

  it("says on the row when a later check fails", async () => {
    setTestFlags({ local_computers: true })
    const { raw } = bridge(
      permStatus({ accessibility: true, screenRecording: true })
    )
    mount()
    await screen.findByText("Accessibility and Screen Recording allowed")
    raw.check.mockRejectedValue(new Error("helper gone"))
    window.dispatchEvent(new Event("focus"))
    expect(
      await screen.findByText("Couldn't check macOS permissions. Try again.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Accessibility and Screen Recording allowed")
    ).toBeNull()
  })

  it.each([
    [{}, "Accessibility and Screen Recording allowed"],
    [{ screenRecording: false }, "Screen Recording is not allowed yet"],
    [{ accessibility: false }, "Accessibility is not allowed yet"],
  ])("sums up the grants on the row: %o", async (grants, summary) => {
    setTestFlags({ local_computers: true })
    bridge(
      permStatus({ accessibility: true, screenRecording: true, ...grants })
    )
    mount()
    expect(await screen.findByText(summary)).toBeInTheDocument()
    expect(screen.queryByTestId("desktop-computer-permissions")).toBeNull()
  })
})
