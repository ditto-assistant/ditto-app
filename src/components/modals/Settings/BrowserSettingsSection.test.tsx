import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DesktopLocalBrowserSettings } from "@/types/desktop"
import AboutTabContent from "./AboutTabContent"
import { BrowserSettingsSection } from "./BrowserSettingsSection"

function makeSettings(
  overrides: Partial<DesktopLocalBrowserSettings> = {}
): DesktopLocalBrowserSettings {
  return {
    version: 1,
    engine: "system-chrome",
    webLinkOpenDestination: "ditto",
    localUrlOpenDestination: "ditto",
    showFullUrl: false,
    annotationScreenshots: "always",
    downloadLocation: "",
    askWhereToSaveDownloads: false,
    historyAccess: "always_ask",
    useSiteToolsByDefault: true,
    developerFullCdp: false,
    defaultPermissions: {
      browsing: "allow",
      downloads: "allow",
      uploads: "ask",
      posting: "ask",
    },
    sitePermissions: [],
    downloadHistory: [],
    browsingHistory: [],
    ...overrides,
  }
}

describe("BrowserSettingsSection", () => {
  let state: DesktopLocalBrowserSettings
  const getSettings = vi.fn()
  const updateSettings = vi.fn()
  const upsertSitePermission = vi.fn()
  const removeSitePermission = vi.fn()
  const clearBrowsingData = vi.fn()
  const pickDownloadDirectory = vi.fn()

  beforeEach(() => {
    state = makeSettings()
    getSettings.mockReset().mockImplementation(async () => ({
      ok: true,
      value: state,
    }))
    updateSettings.mockReset().mockImplementation(async (patch) => {
      state = {
        ...state,
        ...patch,
        defaultPermissions: {
          ...state.defaultPermissions,
          ...(patch.defaultPermissions ?? {}),
        },
      }
      return { ok: true, value: state }
    })
    upsertSitePermission.mockReset().mockImplementation(async (rule) => {
      state = {
        ...state,
        sitePermissions: [
          ...state.sitePermissions.filter((r) => r.pattern !== rule.pattern),
          rule,
        ],
      }
      return { ok: true, value: state }
    })
    removeSitePermission.mockReset().mockImplementation(async (pattern) => {
      state = {
        ...state,
        sitePermissions: state.sitePermissions.filter(
          (r) => r.pattern !== pattern
        ),
      }
      return { ok: true, value: state }
    })
    clearBrowsingData.mockReset().mockImplementation(async () => {
      state = { ...state, browsingHistory: [], downloadHistory: [] }
      return { ok: true, value: state }
    })
    pickDownloadDirectory.mockReset().mockImplementation(async () => {
      state = { ...state, downloadLocation: "/Users/test/Downloads/Ditto" }
      return { ok: true, value: state }
    })

    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        localBrowser: {
          getSettings,
          updateSettings,
          upsertSitePermission,
          removeSitePermission,
          clearBrowsingData,
          pickDownloadDirectory,
          onSettings: () => () => {},
        },
      },
    })
  })

  afterEach(() => {
    cleanup()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("renders all parity sections, keeps CAPTCHAs human-takeover-only, and updates engine/WebMCP/CDP toggles", async () => {
    const onToggleBrowserControl = vi.fn()
    const view = render(() => (
      <BrowserSettingsSection
        browserControlEnabled={true}
        onToggleBrowserControl={onToggleBrowserControl}
      />
    ))

    await waitFor(() => expect(getSettings).toHaveBeenCalledTimes(1))

    // Never renders an automated CAPTCHA solver toggle.
    expect(view.queryByText(/Solve CAPTCHAs/i)).toBeNull()
    expect(view.getByTestId("browser-settings-captcha-notice")).toBeTruthy()

    // Change browser engine to Ditto Electron once persisted settings load.
    const engineSelect = view.getByTestId(
      "browser-settings-engine-select"
    ) as HTMLSelectElement
    await waitFor(() => expect(engineSelect.disabled).toBe(false))
    fireEvent.change(engineSelect, { target: { value: "ditto-electron" } })
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({ engine: "ditto-electron" })
    )

    expect(view.queryByText("Desktop updates")).toBeNull()
    await fireEvent.click(
      view.getByText("Advanced browser permissions and developer mode")
    )
    // Wait for busy state to settle before toggling Developer mode full CDP access.
    const cdpToggle = view.getByRole("switch", {
      name: /Enable full CDP access/i,
    }) as HTMLInputElement
    await waitFor(() => expect(cdpToggle.disabled).toBe(false))
    fireEvent.click(cdpToggle)
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledWith({ developerFullCdp: true })
    )
  })

  it("adds and removes custom website permission rules in the matrix", async () => {
    const view = render(() => (
      <BrowserSettingsSection
        browserControlEnabled={true}
        onToggleBrowserControl={() => {}}
      />
    ))

    await waitFor(() => expect(getSettings).toHaveBeenCalledTimes(1))
    expect(
      view.getByText(/enables unattended local posting on that site/i)
    ).toBeTruthy()

    await fireEvent.click(
      view.getByText("Advanced browser permissions and developer mode")
    )
    fireEvent.click(view.getByTestId("browser-permissions-add-btn"))
    const patternInput = (await waitFor(() =>
      view.getByTestId("browser-permissions-pattern-input")
    )) as HTMLInputElement
    fireEvent.input(patternInput, { target: { value: "x.com" } })
    const saveBtn = view.getByTestId(
      "browser-permissions-save-site"
    ) as HTMLButtonElement
    await waitFor(() => expect(saveBtn.disabled).toBe(false))
    fireEvent.click(saveBtn)

    await waitFor(() =>
      expect(upsertSitePermission).toHaveBeenCalledWith({
        pattern: "x.com",
        browsing: "allow",
        downloads: "allow",
        uploads: "ask",
        posting: "ask",
      })
    )
    const removeBtn = await waitFor(() =>
      view.getByTestId("browser-permissions-remove-x.com")
    )
    fireEvent.click(removeBtn)
    await waitFor(() =>
      expect(removeSitePermission).toHaveBeenCalledWith("x.com")
    )
  })

  it("renders Desktop updates idle auto-update toggle, surfaces active blockers, and triggers install", async () => {
    let updateState = {
      kind: "ready" as const,
      version: "1.9.0",
      currentVersion: "1.8.0",
      percent: 100,
      manual: false,
      failed: null,
      checkedAt: 1_760_000_000_000,
      seq: 3,
      autoUpdateWhenIdle: false,
      idleRestartBlockedReasons: ["Discord bridge", "1 browser tab"],
    }
    const setAutoUpdateWhenIdle = vi.fn(async (enabled: boolean) => {
      updateState = { ...updateState, autoUpdateWhenIdle: enabled, seq: 4 }
      return updateState
    })
    const install = vi.fn(async () => undefined)
    const check = vi.fn(async () => updateState)
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        localBrowser: {
          getSettings,
          updateSettings,
          upsertSitePermission,
          removeSitePermission,
          clearBrowsingData,
          pickDownloadDirectory,
          onSettings: () => () => {},
        },
        updates: {
          state: vi.fn(async () => updateState),
          check,
          download: vi.fn(async () => updateState),
          install,
          setAutoUpdateWhenIdle,
          onState: () => () => {},
        },
      },
    })

    const view = render(() => <AboutTabContent />)

    const status = await waitFor(() =>
      view.getByTestId("browser-settings-update-status")
    )
    expect(status.textContent).toBe("Update 1.9.0 ready to install.")

    const idleToggle = view.getByRole("switch", {
      name: /Automatically install updates when Ditto is idle/i,
    }) as HTMLInputElement
    await waitFor(() => expect(idleToggle.disabled).toBe(false))
    fireEvent.click(idleToggle)
    await waitFor(() =>
      expect(setAutoUpdateWhenIdle).toHaveBeenCalledWith(true)
    )
    await waitFor(() =>
      expect(status.textContent).toContain("Discord bridge, 1 browser tab")
    )

    const restartBtn = view.getByTestId(
      "browser-settings-restart-update-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(restartBtn.disabled).toBe(false))
    fireEvent.click(restartBtn)
    await waitFor(() => expect(install).toHaveBeenCalledTimes(1))
  })

  it("ignores a stale initial update state that resolves after a newer onState push", async () => {
    let resolveInitialState: ((value: unknown) => void) | undefined
    const statePromise = new Promise((resolve) => {
      resolveInitialState = resolve
    })
    let pushState: ((value: unknown) => void) | undefined
    const callOrder: string[] = []
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        localBrowser: {
          getSettings,
          updateSettings,
          upsertSitePermission,
          removeSitePermission,
          clearBrowsingData,
          pickDownloadDirectory,
          onSettings: () => () => {},
        },
        updates: {
          state: vi.fn(() => {
            callOrder.push("state")
            return statePromise
          }),
          check: vi.fn(async () => null),
          download: vi.fn(async () => null),
          install: vi.fn(async () => undefined),
          setAutoUpdateWhenIdle: vi.fn(async () => null),
          onState: vi.fn((cb: (value: unknown) => void) => {
            callOrder.push("onState")
            pushState = cb
            return () => {}
          }),
        },
      },
    })

    const view = render(() => <AboutTabContent />)

    await waitFor(() => expect(pushState).toBeDefined())
    expect(callOrder).toEqual(["onState", "state"])

    pushState?.({
      kind: "ready",
      version: "2.0.0",
      currentVersion: "1.9.0",
      percent: 100,
      manual: false,
      failed: null,
      checkedAt: 1_760_000_000_000,
      seq: 5,
      autoUpdateWhenIdle: true,
      idleRestartBlockedReasons: [],
    })

    const status = await waitFor(() =>
      view.getByTestId("browser-settings-update-status")
    )
    expect(status.textContent).toBe(
      "Update 2.0.0 ready: will install automatically once Ditto is idle."
    )

    resolveInitialState?.({
      kind: "idle",
      version: null,
      currentVersion: "1.9.0",
      percent: null,
      manual: false,
      failed: null,
      checkedAt: 1_760_000_000_000,
      seq: 2,
      autoUpdateWhenIdle: false,
      idleRestartBlockedReasons: [],
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(status.textContent).toBe(
      "Update 2.0.0 ready: will install automatically once Ditto is idle."
    )
  })

  it("opens inline Password manager and Extension manager panels and loads/removes extensions", async () => {
    let installed = [
      {
        id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        name: "Test Helper",
        version: "1.0.0",
        manifestVersion: 3,
      },
    ]
    const listExtensions = vi.fn(async () => ({ ok: true, value: installed }))
    const loadUnpackedExtension = vi.fn(async () => {
      const added = {
        id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        name: "New Ext",
        version: "2.0.0",
        manifestVersion: 3,
      }
      installed = [...installed, added]
      return { ok: true, value: added }
    })
    const removeExtension = vi.fn(async (id: string) => {
      installed = installed.filter((e) => e.id !== id)
      return { ok: true, value: { removed: true, id } }
    })
    const installWebStoreExtension = vi.fn(async (raw: string) => {
      const added = {
        id: "ddkjiahejlhfcafbddmgiahcphecmpfh",
        name: `Store (${raw})`,
        version: "3.0.0",
        manifestVersion: 3,
      }
      installed = [...installed, added]
      return { ok: true, value: added }
    })
    const openChromeWebStore = vi.fn(async () => ({
      ok: true,
      value: { opened: true, url: "https://chromewebstore.google.com/" },
    }))
    state = makeSettings({ engine: "ditto-electron" })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        localBrowser: {
          getSettings,
          updateSettings,
          upsertSitePermission,
          removeSitePermission,
          clearBrowsingData,
          pickDownloadDirectory,
          listExtensions,
          loadUnpackedExtension,
          installWebStoreExtension,
          openChromeWebStore,
          removeExtension,
          onSettings: () => () => {},
        },
      },
    })

    const view = render(() => (
      <BrowserSettingsSection
        browserControlEnabled={true}
        onToggleBrowserControl={() => {}}
      />
    ))

    await waitFor(() => expect(getSettings).toHaveBeenCalledTimes(1))

    // Password manager button opens inline panel (no longer a dead no-op).
    fireEvent.click(view.getByTestId("browser-settings-passwords-btn"))
    const passwordsPanel = await waitFor(() =>
      view.getByTestId("browser-settings-passwords-panel")
    )
    expect(passwordsPanel).toBeTruthy()

    // Clear saved browser data renders confirmation inline inside the passwords panel.
    fireEvent.click(
      view.getByTestId("browser-settings-passwords-clear-data-btn")
    )
    const inlineConfirm = await waitFor(() =>
      view.getByTestId("browser-settings-passwords-clear-data-confirm")
    )
    expect(passwordsPanel.contains(inlineConfirm)).toBe(true)
    expect(clearBrowsingData).not.toHaveBeenCalled()

    // Cancel disarms confirmation without clearing.
    fireEvent.click(
      view.getByTestId("browser-settings-passwords-clear-data-cancel")
    )
    await waitFor(() =>
      expect(
        view.getByTestId("browser-settings-passwords-clear-data-btn")
      ).toBeTruthy()
    )
    expect(clearBrowsingData).not.toHaveBeenCalled()

    // Confirming inside the passwords panel executes clearBrowsingData and disarms.
    fireEvent.click(
      view.getByTestId("browser-settings-passwords-clear-data-btn")
    )
    fireEvent.click(
      await waitFor(() =>
        view.getByTestId("browser-settings-passwords-clear-data-confirm")
      )
    )
    await waitFor(() => expect(clearBrowsingData).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(
        view.getByTestId("browser-settings-passwords-clear-data-btn")
      ).toBeTruthy()
    )

    // Extension manager button is visible and loads installed extensions.
    fireEvent.click(view.getByTestId("browser-settings-extensions-btn"))
    await waitFor(() => expect(listExtensions).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(
        view.getByTestId(
          "browser-extension-row-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        )
      ).toBeTruthy()
    )

    // Load unpacked extension and remove an extension.
    fireEvent.click(view.getByTestId("browser-settings-extensions-load-btn"))
    await waitFor(() => expect(loadUnpackedExtension).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(
        view.getByTestId(
          "browser-extension-row-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        )
      ).toBeTruthy()
    )

    fireEvent.click(
      view.getByTestId(
        "browser-extension-remove-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      )
    )
    await waitFor(() =>
      expect(removeExtension).toHaveBeenCalledWith(
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      )
    )

    // Open Chrome Web Store and install an extension by ID/URL.
    const openStoreBtn = view.getByTestId(
      "browser-settings-extensions-open-store-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(openStoreBtn.disabled).toBe(false))
    fireEvent.click(openStoreBtn)
    await waitFor(() => expect(openChromeWebStore).toHaveBeenCalledTimes(1))

    const storeInput = view.getByTestId(
      "browser-settings-extensions-webstore-input"
    ) as HTMLInputElement
    const installStoreBtn = view.getByTestId(
      "browser-settings-extensions-webstore-install-btn"
    ) as HTMLButtonElement
    await waitFor(() => expect(storeInput.disabled).toBe(false))
    fireEvent.input(storeInput, {
      target: { value: "ddkjiahejlhfcafbddmgiahcphecmpfh" },
    })
    await waitFor(() => expect(installStoreBtn.disabled).toBe(false))
    fireEvent.click(installStoreBtn)
    await waitFor(() =>
      expect(installWebStoreExtension).toHaveBeenCalledWith(
        "ddkjiahejlhfcafbddmgiahcphecmpfh"
      )
    )
    await waitFor(() =>
      expect(
        view.getByTestId(
          "browser-extension-row-ddkjiahejlhfcafbddmgiahcphecmpfh"
        )
      ).toBeTruthy()
    )
  })
})
