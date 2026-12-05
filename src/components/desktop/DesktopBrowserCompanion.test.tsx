import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DesktopLocalBrowserCompanionStatus } from "@/types/desktop"
import DesktopBrowserCompanion from "./DesktopBrowserCompanion"

const mocks = vi.hoisted(() => ({
  localComputersEnabled: true,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () =>
    flag === "local_computers" ? mocks.localComputersEnabled : false,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    error: (...args: unknown[]) => mocks.toastError(...args),
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
  },
}))

const VALID_EXT_ID = "abcdefghijklmnopabcdefghijklmnop"

function makeStatus(
  overrides: Partial<DesktopLocalBrowserCompanionStatus> = {}
): DesktopLocalBrowserCompanionStatus {
  return {
    hostName: "ai.omniaura.ditto.companion",
    extensionId: VALID_EXT_ID,
    extensionIdSource: "published",
    publicationPending: false,
    installed: false,
    nativeHostRegistered: false,
    nativeHostManifestPath:
      "/tmp/ditto-profile/NativeMessagingHosts/ai.omniaura.ditto.companion.json",
    allowedOrigins: [],
    bridgeListening: false,
    bridgeConnected: false,
    connectedClients: 0,
    storeUrl: `https://chromewebstore.google.com/detail/${VALID_EXT_ID}`,
    controlState: "agent",
    agentDriving: false,
    localStopped: false,
    browserControlEnabled: true,
    ...overrides,
  }
}

beforeEach(() => {
  mocks.localComputersEnabled = true
  mocks.toastError.mockReset()
  mocks.toastSuccess.mockReset()
  delete window.dittoDesktop
})

afterEach(() => {
  cleanup()
  delete window.dittoDesktop
})

describe("DesktopBrowserCompanion", () => {
  it("stays hidden when local_computers flag is off", () => {
    mocks.localComputersEnabled = false
    window.dittoDesktop = {
      localBrowser: {
        companionStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: makeStatus(),
        }),
      },
    } as unknown as Window["dittoDesktop"]

    render(() => <DesktopBrowserCompanion />)
    flush()
    expect(screen.queryByTestId("desktop-browser-companion")).toBeNull()
  })

  it("shows extension status, offers install, and registers/unregisters native host", async () => {
    const companionStatus = vi.fn().mockResolvedValue({
      ok: true,
      value: makeStatus(),
    })
    const openCompanionInstallPage = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        extensionId: VALID_EXT_ID,
        storeUrl: `https://chromewebstore.google.com/detail/${VALID_EXT_ID}`,
        targetId: "t-1",
      },
    })
    const registerCompanionHost = vi.fn().mockResolvedValue({
      ok: true,
      value: makeStatus({
        nativeHostRegistered: true,
        bridgeListening: true,
        allowedOrigins: [`chrome-extension://${VALID_EXT_ID}/`],
      }),
    })
    const unregisterCompanionHost = vi.fn().mockResolvedValue({
      ok: true,
      value: makeStatus({
        nativeHostRegistered: false,
        bridgeListening: false,
      }),
    })
    let onStatusCb:
      | ((next: DesktopLocalBrowserCompanionStatus) => void)
      | undefined

    window.dittoDesktop = {
      localBrowser: {
        companionStatus,
        openCompanionInstallPage,
        registerCompanionHost,
        unregisterCompanionHost,
        onCompanionStatus: vi.fn((cb) => {
          onStatusCb = cb
          return () => {}
        }),
      },
    } as unknown as Window["dittoDesktop"]

    render(() => <DesktopBrowserCompanion />)
    flush()

    await waitFor(() => {
      expect(screen.getByTestId("companion-extension-badge")).toHaveTextContent(
        "Extension not installed"
      )
      expect(screen.getByTestId("companion-host-badge")).toHaveTextContent(
        "Native host not registered"
      )
    })

    fireEvent.click(screen.getByTestId("companion-install-btn"))
    await waitFor(() => {
      expect(openCompanionInstallPage).toHaveBeenCalledTimes(1)
      expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    })
    await Promise.resolve()
    flush()

    fireEvent.click(screen.getByTestId("companion-register-btn"))
    await waitFor(() => {
      expect(registerCompanionHost).toHaveBeenCalledWith(undefined)
      expect(screen.getByTestId("companion-host-badge")).toHaveTextContent(
        "Native host registered"
      )
      expect(mocks.toastSuccess).toHaveBeenCalledTimes(2)
    })
    await Promise.resolve()
    flush()

    // Live bridge event shows agent driving status.
    onStatusCb?.(
      makeStatus({
        installed: true,
        nativeHostRegistered: true,
        bridgeConnected: true,
        agentDriving: true,
        controlState: "agent",
      })
    )
    flush()
    await waitFor(() => {
      expect(screen.getByTestId("companion-extension-badge")).toHaveTextContent(
        "Extension installed"
      )
      expect(screen.getByTestId("companion-bridge-badge")).toHaveTextContent(
        "Side panel connected · Agent driving"
      )
    })

    fireEvent.click(screen.getByTestId("companion-unregister-btn"))
    await waitFor(() => {
      expect(unregisterCompanionHost).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId("companion-host-badge")).toHaveTextContent(
        "Native host not registered"
      )
    })
  })

  it("validates unpacked developer extension IDs when CWS publication is pending", async () => {
    const registerCompanionHost = vi.fn().mockResolvedValue({
      ok: true,
      value: makeStatus({
        extensionId: VALID_EXT_ID,
        extensionIdSource: "custom",
        publicationPending: true,
        nativeHostRegistered: true,
      }),
    })

    window.dittoDesktop = {
      localBrowser: {
        companionStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: makeStatus({
            extensionId: "",
            extensionIdSource: "unconfigured",
            publicationPending: true,
          }),
        }),
        registerCompanionHost,
        onCompanionStatus: vi.fn(() => () => {}),
      },
    } as unknown as Window["dittoDesktop"]

    render(() => <DesktopBrowserCompanion />)
    flush()

    await waitFor(() => {
      expect(screen.getByTestId("companion-extension-badge")).toHaveTextContent(
        "Chrome Web Store listing pending"
      )
    })

    fireEvent.click(screen.getByTestId("companion-toggle-dev-id"))
    flush()
    const input = (await screen.findByTestId(
      "companion-dev-id-input"
    )) as HTMLInputElement

    fireEvent.input(input, { target: { value: "invalid-id" } })
    flush()
    fireEvent.click(screen.getByTestId("companion-dev-id-register"))
    flush()
    await waitFor(() => {
      expect(screen.getByTestId("companion-error")).toHaveTextContent(
        /32-character Chrome extension ID/i
      )
    })
    expect(registerCompanionHost).not.toHaveBeenCalled()

    fireEvent.input(input, { target: { value: VALID_EXT_ID } })
    flush()
    fireEvent.click(screen.getByTestId("companion-dev-id-register"))
    flush()
    await waitFor(() => {
      expect(registerCompanionHost).toHaveBeenCalledWith(VALID_EXT_ID)
    })
  })
})
