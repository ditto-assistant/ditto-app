import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DesktopLocalBrowserSettings } from "@/types/desktop"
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
})
