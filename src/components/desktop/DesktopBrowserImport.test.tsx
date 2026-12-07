import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import DesktopBrowserImport from "./DesktopBrowserImport"

const mocks = vi.hoisted(() => ({
  localComputersEnabled: true,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  confirmOptions: null as {
    title: string
    onConfirm: () => void
  } | null,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () =>
    flag === "local_computers" ? mocks.localComputersEnabled : false,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
  },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: (opts: {
      title: string
      onConfirm: () => void
    }) => {
      mocks.confirmOptions = opts
    },
  }),
}))

function installMockLocalBrowser() {
  let progressListener:
    | ((p: { phase: string; percent: number; detail: string }) => void)
    | null = null

  const discoverImportProfiles = vi.fn().mockResolvedValue({
    ok: true,
    value: {
      supported: true,
      platform: "darwin",
      safariNote: "Safari import is planned for a follow-up phase.",
      syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
      profiles: [
        {
          id: "chrome:Default",
          browserId: "chrome",
          browserName: "Google Chrome",
          keychainService: "Chrome Safe Storage",
          profileDirName: "Default",
          displayName: "Personal",
          email: "alice@example.com",
          avatarDataUrl: null,
          available: {
            cookies: true,
            bookmarks: true,
            history: true,
            passwords: true,
            extensions: true,
          },
        },
        {
          id: "brave:Profile 1",
          browserId: "brave",
          browserName: "Brave Browser",
          keychainService: "Brave Safe Storage",
          profileDirName: "Profile 1",
          displayName: "Brave Work",
          email: "",
          avatarDataUrl: null,
          available: {
            cookies: true,
            bookmarks: true,
            history: false,
            passwords: false,
            extensions: true,
          },
        },
      ],
    },
  })

  const importStatus = vi.fn().mockResolvedValue({
    ok: true,
    value: {
      hasImportedData: false,
      lastImportedAt: null,
      lastSource: null,
      lastCounts: null,
      trackedCounts: {
        cookies: 0,
        bookmarks: 0,
        historyUrls: 0,
        passwords: 0,
        extensions: 0,
      },
      extensions: [],
      syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
    },
  })

  const runImport = vi.fn().mockImplementation(async () => {
    progressListener?.({
      phase: "cookies",
      percent: 75,
      detail: "Loaded 14 cookies…",
    })
    return {
      ok: true,
      value: {
        importedAt: "2026-12-05T20:00:00.000Z",
        source: {
          id: "chrome:Default",
          browserId: "chrome",
          browserName: "Google Chrome",
          profileDirName: "Default",
          displayName: "Personal",
        },
        categories: [
          "cookies",
          "bookmarks",
          "history",
          "passwords",
          "extensions",
        ],
        counts: {
          cookies: {
            imported: 14,
            skippedExpired: 2,
            skippedProtected: 1,
            failed: 0,
          },
          bookmarks: { imported: 8, skippedDuplicates: 0 },
          history: { imported: 42, importedVisits: 60, skippedDuplicates: 0 },
          passwords: {
            imported: 5,
            skippedDuplicates: 0,
            skippedProtected: 0,
            failed: 0,
          },
          extensions: { found: 1, alreadyInstalled: 0 },
        },
        extensions: [
          {
            id: "aeblfdkhhhdcdjpifhhbdiojplfjncoa",
            name: "1Password",
            version: "8.10.0",
            description: "Password manager",
            enabled: true,
            alreadyInstalled: false,
            storeUrl:
              "https://chromewebstore.google.com/detail/aeblfdkhhhdcdjpifhhbdiojplfjncoa",
          },
        ],
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
      },
    }
  })

  const clearImportedData = vi.fn().mockResolvedValue({
    ok: true,
    value: {
      cleared: {
        cookies: 14,
        bookmarks: 8,
        historyUrls: 42,
        passwords: 5,
        extensions: 1,
      },
    },
  })

  const openExtensionInstallPage = vi.fn().mockResolvedValue({
    ok: true,
    value: {
      extensionId: "aeblfdkhhhdcdjpifhhbdiojplfjncoa",
      storeUrl:
        "https://chromewebstore.google.com/detail/aeblfdkhhhdcdjpifhhbdiojplfjncoa",
      targetId: "t-1",
    },
  })

  const launch = vi
    .fn()
    .mockResolvedValue({ ok: true, value: { running: true } })

  window.dittoDesktop = {
    localBrowser: {
      status: vi
        .fn()
        .mockResolvedValue({ ok: true, value: { running: false } }),
      discoverImportProfiles,
      importStatus,
      runImport,
      clearImportedData,
      openExtensionInstallPage,
      launch,
      onStatus: vi.fn(() => () => {}),
      onImportProgress: vi.fn((cb) => {
        progressListener = cb
        return () => {
          progressListener = null
        }
      }),
    },
  } as unknown as Window["dittoDesktop"]

  return {
    discoverImportProfiles,
    importStatus,
    runImport,
    clearImportedData,
    openExtensionInstallPage,
    launch,
  }
}

beforeEach(() => {
  mocks.localComputersEnabled = true
  mocks.toastSuccess.mockReset()
  mocks.toastError.mockReset()
  mocks.confirmOptions = null
  delete window.dittoDesktop
})

afterEach(() => {
  cleanup()
  delete window.dittoDesktop
})

describe("DesktopBrowserImport", () => {
  it("stays hidden when local_computers feature flag is OFF", () => {
    mocks.localComputersEnabled = false
    installMockLocalBrowser()
    render(() => <DesktopBrowserImport />)
    flush()
    expect(screen.queryByTestId("desktop-browser-import")).toBeNull()
  })

  it("discovers profiles, explains the Keychain prompt, requires explicit consent, runs import, installs extensions, and clears data", async () => {
    const mockApi = installMockLocalBrowser()
    render(() => <DesktopBrowserImport />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByTestId("browser-import-profile-chrome:Default")
      ).toBeInTheDocument()
      expect(
        screen.getByTestId("browser-import-profile-brave:Profile 1")
      ).toBeInTheDocument()
    })

    // Keychain prompt explainer names Chrome Safe Storage before running.
    expect(
      screen.getByTestId("browser-import-keychain-explainer")
    ).toHaveTextContent("Chrome Safe Storage")

    // Switch to Brave -> explainer updates to Brave Safe Storage, then back to Chrome.
    await fireEvent.click(
      screen.getByTestId("browser-import-profile-brave:Profile 1")
    )
    expect(
      screen.getByTestId("browser-import-keychain-explainer")
    ).toHaveTextContent("Brave Safe Storage")
    await fireEvent.click(
      screen.getByTestId("browser-import-profile-chrome:Default")
    )
    expect(
      screen.getByTestId("browser-import-keychain-explainer")
    ).toHaveTextContent("Chrome Safe Storage")

    // Start button stays disabled until explicit consent is checked.
    const startBtn = screen.getByTestId("browser-import-start")
    expect(startBtn).toBeDisabled()

    // Toggling a category after checking consent resets consent so the user must re-confirm.
    await fireEvent.click(screen.getByTestId("browser-import-consent-checkbox"))
    expect(startBtn).not.toBeDisabled()
    await fireEvent.click(screen.getByTestId("browser-import-cat-passwords"))
    expect(startBtn).toBeDisabled()
    await fireEvent.click(screen.getByTestId("browser-import-consent-checkbox"))
    expect(startBtn).not.toBeDisabled()

    mockApi.importStatus.mockResolvedValueOnce({
      ok: true,
      value: {
        hasImportedData: true,
        lastImportedAt: "2026-12-05T20:00:00.000Z",
        lastSource: {
          id: "chrome:Default",
          browserId: "chrome",
          browserName: "Google Chrome",
          profileDirName: "Default",
          displayName: "Personal",
        },
        lastCounts: null,
        trackedCounts: {
          cookies: 14,
          bookmarks: 8,
          historyUrls: 42,
          passwords: 5,
          extensions: 1,
        },
        extensions: [
          {
            id: "aeblfdkhhhdcdjpifhhbdiojplfjncoa",
            name: "1Password",
            version: "8.10.0",
            description: "Password manager",
            enabled: true,
            alreadyInstalled: false,
            storeUrl:
              "https://chromewebstore.google.com/detail/aeblfdkhhhdcdjpifhhbdiojplfjncoa",
          },
        ],
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
      },
    })

    await fireEvent.click(startBtn)

    await waitFor(() => {
      expect(mockApi.runImport).toHaveBeenCalledWith({
        profileId: "chrome:Default",
        consentConfirmed: true,
        categories: {
          cookies: true,
          bookmarks: true,
          history: true,
          passwords: true,
          extensions: true,
        },
      })
      expect(screen.getByTestId("browser-import-summary")).toBeInTheDocument()
      expect(screen.getByTestId("browser-import-counts")).toHaveTextContent(
        "14 imported"
      )
      expect(screen.getByTestId("browser-import-counts")).toHaveTextContent(
        "5 imported"
      )
    })

    // One-click extension install opens CWS page inside Ditto Browser.
    await fireEvent.click(
      screen.getByTestId(
        "browser-import-install-ext-aeblfdkhhhdcdjpifhhbdiojplfjncoa"
      )
    )
    await waitFor(() => {
      expect(mockApi.openExtensionInstallPage).toHaveBeenCalledWith(
        "aeblfdkhhhdcdjpifhhbdiojplfjncoa"
      )
    })

    // Clear imported data prompts confirmation and runs undo.
    await fireEvent.click(screen.getByTestId("browser-import-clear"))
    expect(mocks.confirmOptions?.title).toBe("Clear imported browser data?")
    mocks.confirmOptions?.onConfirm()

    await waitFor(() => {
      expect(mockApi.clearImportedData).toHaveBeenCalledTimes(1)
    })
  })
})
