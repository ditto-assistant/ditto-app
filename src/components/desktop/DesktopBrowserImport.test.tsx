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

  const openFullDiskAccessSettings = vi
    .fn()
    .mockResolvedValue({ ok: true, value: { opened: true } })

  const openFilesAndFoldersSettings = vi
    .fn()
    .mockResolvedValue({ ok: true, value: { opened: true } })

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
      openFullDiskAccessSettings,
      openFilesAndFoldersSettings,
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
    openFullDiskAccessSettings,
    openFilesAndFoldersSettings,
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

  it("shows Full Disk Access guidance with System Settings button for Safari EPERM and imports bookmarks + history once granted", async () => {
    const mockApi = installMockLocalBrowser()
    mockApi.discoverImportProfiles.mockResolvedValueOnce({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        safariNote: "",
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
        profiles: [
          {
            id: "safari:Default",
            browserId: "safari",
            browserName: "Safari",
            keychainService: "",
            profileDirName: "Default",
            displayName: "Safari",
            email: "",
            avatarDataUrl: null,
            requiresFullDiskAccess: true,
            available: {
              cookies: false,
              bookmarks: true,
              history: true,
              passwords: false,
              extensions: false,
            },
          },
        ],
      },
    })

    render(() => <DesktopBrowserImport />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByTestId("browser-import-profile-safari:Default")
      ).toBeInTheDocument()
      expect(
        screen.getByTestId("browser-import-fda-guidance")
      ).toBeInTheDocument()
    })

    // Start button and consent are disabled until Full Disk Access is granted.
    expect(screen.getByTestId("browser-import-start")).toBeDisabled()
    expect(screen.getByTestId("browser-import-consent-checkbox")).toBeDisabled()
    // Safari does not show the Chrome Keychain prompt explainer.
    expect(screen.queryByTestId("browser-import-keychain-explainer")).toBeNull()

    // Clicking Open Full Disk Access Settings invokes the IPC shortcut.
    await fireEvent.click(screen.getByTestId("browser-import-open-fda"))
    await waitFor(() => {
      expect(mockApi.openFullDiskAccessSettings).toHaveBeenCalledTimes(1)
    })

    // Simulate user granting Full Disk Access and clicking Rescan profiles.
    mockApi.discoverImportProfiles.mockResolvedValueOnce({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        safariNote: "",
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
        profiles: [
          {
            id: "safari:Default",
            browserId: "safari",
            browserName: "Safari",
            keychainService: "",
            profileDirName: "Default",
            displayName: "Safari",
            email: "",
            avatarDataUrl: null,
            requiresFullDiskAccess: false,
            available: {
              cookies: false,
              bookmarks: true,
              history: true,
              passwords: false,
              extensions: false,
            },
          },
        ],
      },
    })

    await fireEvent.click(screen.getByTestId("browser-import-fda-rescan"))
    await waitFor(() => {
      expect(screen.queryByTestId("browser-import-fda-guidance")).toBeNull()
      expect(
        screen.getByTestId("browser-import-safari-scope-note")
      ).toBeInTheDocument()
    })

    expect(
      screen.getByTestId("browser-import-cat-bookmarks")
    ).not.toBeDisabled()
    expect(screen.getByTestId("browser-import-cat-history")).not.toBeDisabled()
    expect(screen.getByTestId("browser-import-cat-cookies")).toBeDisabled()
    expect(screen.getByTestId("browser-import-cat-passwords")).toBeDisabled()
    expect(screen.getByTestId("browser-import-cat-extensions")).toBeDisabled()

    // Unchecking History and rescanning must preserve the user's opt-out.
    await fireEvent.click(screen.getByTestId("browser-import-cat-history"))
    expect(screen.getByTestId("browser-import-cat-history")).not.toBeChecked()
    mockApi.discoverImportProfiles.mockResolvedValueOnce({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        safariNote: "",
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
        profiles: [
          {
            id: "safari:Default",
            browserId: "safari",
            browserName: "Safari",
            keychainService: "",
            profileDirName: "Default",
            displayName: "Safari",
            email: "",
            avatarDataUrl: null,
            requiresFullDiskAccess: false,
            available: {
              cookies: false,
              bookmarks: true,
              history: true,
              passwords: false,
              extensions: false,
            },
          },
        ],
      },
    })
    await fireEvent.click(screen.getByTestId("browser-import-rescan"))
    await waitFor(() => {
      expect(mockApi.discoverImportProfiles).toHaveBeenCalledTimes(3)
    })
    expect(screen.getByTestId("browser-import-cat-history")).not.toBeChecked()
    await fireEvent.click(screen.getByTestId("browser-import-cat-history"))
    expect(screen.getByTestId("browser-import-cat-history")).toBeChecked()

    mockApi.runImport.mockResolvedValueOnce({
      ok: true,
      value: {
        importedAt: "2026-12-07T19:00:00.000Z",
        source: {
          id: "safari:Default",
          browserId: "safari",
          browserName: "Safari",
          profileDirName: "Default",
          displayName: "Safari",
        },
        categories: ["bookmarks", "history"],
        counts: {
          cookies: {
            imported: 0,
            skippedExpired: 0,
            skippedProtected: 0,
            failed: 0,
          },
          bookmarks: { imported: 12, skippedDuplicates: 0 },
          history: { imported: 25, importedVisits: 40, skippedDuplicates: 0 },
          passwords: {
            imported: 0,
            skippedDuplicates: 0,
            skippedProtected: 0,
            failed: 0,
          },
          extensions: { found: 0, alreadyInstalled: 0 },
        },
        extensions: [],
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
      },
    })

    await fireEvent.click(screen.getByTestId("browser-import-consent-checkbox"))
    await fireEvent.click(screen.getByTestId("browser-import-start"))

    await waitFor(() => {
      expect(mockApi.runImport).toHaveBeenCalledWith({
        profileId: "safari:Default",
        consentConfirmed: true,
        categories: {
          cookies: false,
          bookmarks: true,
          history: true,
          passwords: false,
          extensions: false,
        },
      })
      expect(screen.getByTestId("browser-import-counts")).toHaveTextContent(
        "12 imported"
      )
      expect(screen.getByTestId("browser-import-counts")).toHaveTextContent(
        "25 pages"
      )
    })
  })

  it("walks through the Files & Folders switch when macOS blocks Chrome and continues on return", async () => {
    const mockApi = installMockLocalBrowser()
    const allowed = await mockApi.discoverImportProfiles()
    const blocked = structuredClone(allowed)
    Object.assign(blocked.value.profiles[0], {
      displayName: "Google Chrome",
      requiresBrowserDataAccess: true,
    })
    mockApi.discoverImportProfiles.mockClear()
    mockApi.discoverImportProfiles.mockResolvedValue(blocked)

    render(() => <DesktopBrowserImport />)
    const guidance = await screen.findByTestId("browser-import-access-guidance")
    expect(guidance).toHaveTextContent("Allow Ditto to read Google Chrome")
    expect(guidance).toHaveTextContent("turn on Google Chrome")
    expect(screen.queryByTestId("browser-import-consent-panel")).toBeNull()

    // Focus alone never rescans: each refused read can raise a macOS notice.
    window.dispatchEvent(new Event("focus"))
    expect(mockApi.discoverImportProfiles).toHaveBeenCalledTimes(1)

    await fireEvent.click(
      screen.getByTestId("browser-import-open-files-folders")
    )
    await waitFor(() =>
      expect(mockApi.openFilesAndFoldersSettings).toHaveBeenCalledTimes(1)
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("browser-import-open-files-folders")
      ).not.toBeDisabled()
    )
    window.dispatchEvent(new Event("focus"))
    await screen.findByTestId("browser-import-access-still-blocked")
    expect(mockApi.discoverImportProfiles).toHaveBeenCalledTimes(2)

    mockApi.discoverImportProfiles.mockResolvedValue(allowed)
    await fireEvent.click(screen.getByTestId("browser-import-access-recheck"))
    await screen.findByTestId("browser-import-consent-panel")
    expect(screen.queryByTestId("browser-import-access-guidance")).toBeNull()
    expect(
      screen.getByTestId("browser-import-profile-chrome:Default")
    ).toHaveAttribute("aria-checked", "true")
  })

  it.each(["browser_data_access_required", "EPERM"])(
    "shows the permission steps instead of a raw error when an import returns %s",
    async (code) => {
      const mockApi = installMockLocalBrowser()
      if (code === "EPERM") {
        // Older desktop builds have no Settings shortcut or dedicated code.
        delete window.dittoDesktop!.localBrowser!.openFilesAndFoldersSettings
      }
      mockApi.runImport.mockResolvedValueOnce({
        ok: false,
        code,
        error: "EPERM: operation not permitted, copyfile '/Users/a/Cookies'",
      })
      render(() => <DesktopBrowserImport />)
      await fireEvent.click(
        await screen.findByTestId("browser-import-consent-checkbox")
      )
      await fireEvent.click(screen.getByTestId("browser-import-start"))
      await screen.findByTestId("browser-import-access-guidance")
      expect(document.body).not.toHaveTextContent("EPERM")
      expect(mocks.toastError).not.toHaveBeenCalled()
    }
  )

  it("shows a generic error, not permission steps, for an unrelated EPERM", async () => {
    const mockApi = installMockLocalBrowser()
    mockApi.runImport.mockResolvedValueOnce({
      ok: false,
      code: "EPERM",
      error: "EPERM: operation not permitted, open '/Users/a/manifest'",
    })
    render(() => <DesktopBrowserImport />)
    await fireEvent.click(
      await screen.findByTestId("browser-import-consent-checkbox")
    )
    await fireEvent.click(screen.getByTestId("browser-import-start"))
    expect(await screen.findByTestId("browser-import-error")).toHaveTextContent(
      "Browser import did not complete. Try again."
    )
    expect(screen.queryByTestId("browser-import-access-guidance")).toBeNull()
  })

  it("surfaces Full Disk Access guidance if runImport fails with full_disk_access_required", async () => {
    const mockApi = installMockLocalBrowser()
    mockApi.discoverImportProfiles.mockResolvedValueOnce({
      ok: true,
      value: {
        supported: true,
        platform: "darwin",
        safariNote: "",
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
        profiles: [
          {
            id: "safari:Default",
            browserId: "safari",
            browserName: "Safari",
            keychainService: "",
            profileDirName: "Default",
            displayName: "Safari",
            email: "",
            avatarDataUrl: null,
            requiresFullDiskAccess: false,
            available: {
              cookies: false,
              bookmarks: true,
              history: true,
              passwords: false,
              extensions: false,
            },
          },
        ],
      },
    })
    mockApi.runImport.mockResolvedValueOnce({
      ok: false,
      code: "full_disk_access_required",
      error: "Full Disk Access required.",
    })

    render(() => <DesktopBrowserImport />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByTestId("browser-import-profile-safari:Default")
      ).toBeInTheDocument()
    })

    await fireEvent.click(screen.getByTestId("browser-import-consent-checkbox"))
    await fireEvent.click(screen.getByTestId("browser-import-start"))

    await waitFor(() => {
      expect(mockApi.runImport).toHaveBeenCalledWith({
        profileId: "safari:Default",
        consentConfirmed: true,
        categories: {
          cookies: false,
          bookmarks: true,
          history: true,
          passwords: false,
          extensions: false,
        },
      })
      expect(screen.getByTestId("browser-import-error")).toHaveTextContent(
        "Full Disk Access"
      )
      expect(
        screen.getByTestId("browser-import-fda-guidance")
      ).toBeInTheDocument()
      expect(screen.getByTestId("browser-import-open-fda")).toBeInTheDocument()
      expect(screen.getByTestId("browser-import-start")).toBeDisabled()
    })
  })

  it("shows Windows DPAPI copy, platform-neutral consent, and DPAPI-specific wrong_key guidance on win32", async () => {
    const mockApi = installMockLocalBrowser()
    mockApi.discoverImportProfiles.mockResolvedValueOnce({
      ok: true,
      value: {
        supported: true,
        platform: "win32",
        safariNote: "",
        syncDisclosure: "Google Sync stays off unless you enable it in Chrome.",
        profiles: [
          {
            id: "chrome:Default",
            browserId: "chrome",
            browserName: "Google Chrome",
            keychainService: "",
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
        ],
      },
    })
    mockApi.runImport.mockResolvedValueOnce({
      ok: false,
      code: "wrong_key",
      error: "Decryption failed.",
    })

    render(() => <DesktopBrowserImport />)
    flush()

    await waitFor(() => {
      expect(
        screen.getByTestId("browser-import-keychain-explainer")
      ).toHaveTextContent("Windows DPAPI decryption: Google Chrome")
    })

    const consentCheckbox = screen.getByTestId(
      "browser-import-consent-checkbox"
    )
    expect(consentCheckbox.closest("label")).toHaveTextContent(
      "on this computer"
    )
    expect(consentCheckbox.closest("label")?.textContent).not.toMatch(
      /on this Mac/i
    )

    await fireEvent.click(consentCheckbox)
    await fireEvent.click(screen.getByTestId("browser-import-start"))

    await waitFor(() => {
      const errorBox = screen.getByTestId("browser-import-error")
      expect(errorBox).toHaveTextContent(
        "Could not decrypt encrypted items with this profile's saved encryption key."
      )
      expect(errorBox.textContent).not.toMatch(/Keychain/i)
    })
  })
})
