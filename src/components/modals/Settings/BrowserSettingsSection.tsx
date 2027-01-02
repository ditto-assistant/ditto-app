import { removesListItem } from "@/lib/doubleClick"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import {
  AlertTriangle,
  Globe,
  Plus,
  ShieldCheck,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch as ToggleSwitch } from "@/components/ui/switch"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import type {
  DesktopBrowserPermissionMode,
  DesktopBrowserPermissionSet,
  DesktopBrowserSitePermissionRule,
  DesktopLocalBrowserSettings,
} from "@/types/desktop"

const DEFAULT_BROWSER_SETTINGS: DesktopLocalBrowserSettings = {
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
}

const SELECT_CLASS =
  "h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"

export interface BrowserSettingsSectionProps {
  browserControlEnabled: boolean
  browserControlBusy?: boolean
  onToggleBrowserControl: (enabled: boolean) => void
  onOpenImport?: () => void
  onOpenPasswords?: () => void
  onOpenExtensions?: () => void
}

export const BrowserSettingsSection: Component<BrowserSettingsSectionProps> = (
  props
) => {
  const t = useT()
  const api = () =>
    typeof window !== "undefined"
      ? window.dittoDesktop?.localBrowser
      : undefined
  const [settings, setSettings] = createSignal<DesktopLocalBrowserSettings>(
    DEFAULT_BROWSER_SETTINGS
  )
  const [loaded, setLoaded] = createSignal(false)
  const [loadError, setLoadError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const controlsDisabled = createMemo(() => busy() || !loaded())
  const [showHistory, setShowHistory] = createSignal(false)
  const [showDownloads, setShowDownloads] = createSignal(false)
  const [showPasswords, setShowPasswords] = createSignal(false)
  const [showExtensions, setShowExtensions] = createSignal(false)
  const [extensionsLoading, setExtensionsLoading] = createSignal(false)
  const [extensionsError, setExtensionsError] = createSignal<string | null>(
    null
  )
  const [extensions, setExtensions] = createSignal<
    Array<{
      id: string
      name: string
      version: string
      manifestVersion?: number
      path?: string
    }>
  >([])
  const [webStoreInput, setWebStoreInput] = createSignal("")
  const [showAddSite, setShowAddSite] = createSignal(false)
  const [confirmClearData, setConfirmClearData] = createSignal(false)
  const [confirmPasswordClearData, setConfirmPasswordClearData] =
    createSignal(false)
  const [newPattern, setNewPattern] = createSignal("")
  const [newRuleBrowsing, setNewRuleBrowsing] =
    createSignal<DesktopBrowserPermissionMode>("allow")
  const [newRuleDownloads, setNewRuleDownloads] =
    createSignal<DesktopBrowserPermissionMode>("allow")
  const [newRuleUploads, setNewRuleUploads] =
    createSignal<DesktopBrowserPermissionMode>("ask")
  const [newRulePosting, setNewRulePosting] =
    createSignal<DesktopBrowserPermissionMode>("ask")

  const loadSettings = async () => {
    const localBrowser = api()
    if (!localBrowser?.getSettings) {
      setLoadError(t(msg("Browser settings are unavailable on this platform.")))
      return
    }
    try {
      const res = await localBrowser.getSettings()
      if (res.ok && res.value) {
        setSettings(res.value)
        setLoaded(true)
        setLoadError(null)
      } else {
        setLoadError(
          (!res.ok && res.error) || t(msg("Could not load browser settings."))
        )
      }
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : t(msg("Could not load browser settings."))
      )
    }
  }

  createEffect(
    () => api(),
    (localBrowser) => {
      void loadSettings()
      if (!localBrowser?.onSettings) return
      return localBrowser.onSettings((next) => {
        if (next) {
          setSettings(next)
          setLoaded(true)
          setLoadError(null)
        }
      })
    }
  )

  const refreshExtensions = async () => {
    const localBrowser = api()
    if (!localBrowser?.listExtensions) return
    setExtensionsLoading(true)
    setExtensionsError(null)
    try {
      const res = await localBrowser.listExtensions()
      if (res.ok && Array.isArray(res.value)) {
        setExtensions(res.value)
      } else {
        setExtensionsError(
          (!res.ok && res.error) || t(msg("Could not list browser extensions."))
        )
      }
    } catch (error) {
      setExtensionsError(
        error instanceof Error
          ? error.message
          : t(msg("Could not list browser extensions."))
      )
    } finally {
      setExtensionsLoading(false)
    }
  }

  const handleLoadUnpackedExtension = async () => {
    const localBrowser = api()
    if (!localBrowser?.loadUnpackedExtension) return
    setBusy(true)
    try {
      const res = await localBrowser.loadUnpackedExtension()
      if (res.ok && res.value) {
        toast.success(
          t(msg("Loaded extension")) + ` ${res.value.name || res.value.id}.`
        )
        await refreshExtensions()
      } else if (!res.ok && res.code !== "cancelled") {
        toast.error(res.error || t(msg("Could not load browser extension.")))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not load browser extension."))
      )
    } finally {
      setBusy(false)
    }
  }

  const handleInstallWebStoreExtension = async () => {
    const localBrowser = api()
    const raw = webStoreInput().trim()
    if (!localBrowser?.installWebStoreExtension || !raw) return
    setBusy(true)
    setExtensionsError(null)
    try {
      const res = await localBrowser.installWebStoreExtension(raw)
      if (res.ok && res.value) {
        setWebStoreInput("")
        toast.success(
          t(msg("Loaded extension")) + ` ${res.value.name || res.value.id}.`
        )
        await refreshExtensions()
      } else if (!res.ok) {
        const errText = res.error || t(msg("Could not load browser extension."))
        setExtensionsError(errText)
        toast.error(errText)
      }
    } catch (error) {
      const errText =
        error instanceof Error
          ? error.message
          : t(msg("Could not load browser extension."))
      setExtensionsError(errText)
      toast.error(errText)
    } finally {
      setBusy(false)
    }
  }

  const handleOpenChromeWebStore = async () => {
    const localBrowser = api()
    if (!localBrowser?.openChromeWebStore) return
    setBusy(true)
    setExtensionsError(null)
    try {
      const res = await localBrowser.openChromeWebStore()
      if (!res.ok) {
        const errText = res.error || t(msg("Could not load browser extension."))
        setExtensionsError(errText)
        toast.error(errText)
      }
    } catch (error) {
      const errText =
        error instanceof Error
          ? error.message
          : t(msg("Could not load browser extension."))
      setExtensionsError(errText)
      toast.error(errText)
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveExtension = async (extensionId: string) => {
    const localBrowser = api()
    if (!localBrowser?.removeExtension) return
    setBusy(true)
    try {
      const res = await localBrowser.removeExtension(extensionId)
      if (res.ok) {
        toast.success(t(msg("Extension removed.")))
        await refreshExtensions()
      } else {
        toast.error(res.error || t(msg("Could not remove browser extension.")))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not remove browser extension."))
      )
    } finally {
      setBusy(false)
    }
  }

  const patchSettings = async (
    patch: Partial<DesktopLocalBrowserSettings>,
    successMsg?: string,
    rollbackSelect?: HTMLSelectElement,
    rollbackValue?: string
  ) => {
    const localBrowser = api()
    if (!localBrowser?.updateSettings || !loaded()) return
    setBusy(true)
    try {
      const res = await localBrowser.updateSettings(patch)
      if (res.ok && res.value) {
        setSettings(res.value)
        if (successMsg) toast.success(successMsg)
      } else {
        if (rollbackSelect && rollbackValue !== undefined) {
          rollbackSelect.value = rollbackValue
        }
        toast.error(
          (!res.ok && res.error) || t(msg("Could not update browser settings."))
        )
        void loadSettings()
      }
    } catch (error) {
      if (rollbackSelect && rollbackValue !== undefined) {
        rollbackSelect.value = rollbackValue
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not update browser settings."))
      )
      void loadSettings()
    } finally {
      setBusy(false)
    }
  }

  const updateDefaultPermission = (
    key: keyof DesktopBrowserPermissionSet,
    value: DesktopBrowserPermissionMode,
    selectEl?: HTMLSelectElement
  ) => {
    const previous = settings().defaultPermissions[key]
    void patchSettings(
      {
        defaultPermissions: {
          ...settings().defaultPermissions,
          [key]: value,
        },
      },
      undefined,
      selectEl,
      previous
    )
  }

  const upsertSiteRule = async (
    rule: DesktopBrowserSitePermissionRule,
    rollbackSelect?: HTMLSelectElement,
    rollbackValue?: string
  ) => {
    const localBrowser = api()
    if (!localBrowser?.upsertSitePermission || !loaded()) return
    setBusy(true)
    try {
      const res = await localBrowser.upsertSitePermission(rule)
      if (res.ok && res.value) {
        setSettings(res.value)
        setNewPattern("")
        setShowAddSite(false)
      } else {
        if (rollbackSelect && rollbackValue !== undefined) {
          rollbackSelect.value = rollbackValue
        }
        toast.error(
          (!res.ok && res.error) || t(msg("Invalid website pattern."))
        )
      }
    } catch (error) {
      if (rollbackSelect && rollbackValue !== undefined) {
        rollbackSelect.value = rollbackValue
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not save website rule."))
      )
    } finally {
      setBusy(false)
    }
  }

  const removeSiteRule = async (pattern: string) => {
    const localBrowser = api()
    if (!localBrowser?.removeSitePermission || !loaded()) return
    setBusy(true)
    try {
      const res = await localBrowser.removeSitePermission(pattern)
      if (res.ok && res.value) {
        setSettings(res.value)
      } else if (!res.ok) {
        toast.error(res.error || t(msg("Could not remove website rule.")))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not remove website rule."))
      )
    } finally {
      setBusy(false)
    }
  }

  const handlePickDownloadDir = async () => {
    const localBrowser = api()
    if (!localBrowser?.pickDownloadDirectory || !loaded()) return
    setBusy(true)
    try {
      const res = await localBrowser.pickDownloadDirectory()
      if (res.ok && res.value) {
        setSettings(res.value)
      } else if (!res.ok) {
        toast.error(res.error || t(msg("Could not update download folder.")))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not update download folder."))
      )
    } finally {
      setBusy(false)
    }
  }

  const handleClearBrowsingData = async () => {
    const localBrowser = api()
    if (!localBrowser?.clearBrowsingData || !loaded()) return
    setBusy(true)
    try {
      const res = await localBrowser.clearBrowsingData()
      if (res.ok && res.value) {
        setSettings(res.value)
        setConfirmClearData(false)
        setConfirmPasswordClearData(false)
        toast.success(t(msg("Cleared built-in browser data.")))
      } else if (!res.ok) {
        toast.error(res.error || t(msg("Could not clear browsing data.")))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not clear browsing data."))
      )
    } finally {
      setBusy(false)
    }
  }

  const handleClearHistory = async () => {
    const localBrowser = api()
    if (!localBrowser?.clearBrowsingHistory || !loaded()) return
    setBusy(true)
    try {
      const res = await localBrowser.clearBrowsingHistory()
      if (res.ok && res.value) {
        setSettings(res.value)
      } else if (!res.ok) {
        toast.error(res.error || t(msg("Could not clear browsing history.")))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not clear browsing history."))
      )
    } finally {
      setBusy(false)
    }
  }

  const handleClearDownloads = async () => {
    const localBrowser = api()
    if (!localBrowser?.clearDownloadHistory || !loaded()) return
    setBusy(true)
    try {
      const res = await localBrowser.clearDownloadHistory()
      if (res.ok && res.value) {
        setSettings(res.value)
      } else if (!res.ok) {
        toast.error(res.error || t(msg("Could not clear download history.")))
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(msg("Could not clear download history."))
      )
    } finally {
      setBusy(false)
    }
  }

  const downloadLocationLabel = createMemo(
    () => settings().downloadLocation || t(msg("System Downloads folder"))
  )

  return (
    <div class="space-y-5" data-testid="browser-settings-section">
      {/* Master Browser Control Toggle */}
      <div class="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-card/60 p-3.5">
        <div class="flex min-w-0 items-center gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background">
            <Globe class="h-4 w-4 text-foreground" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <div class="text-sm font-medium text-foreground">
              <T>Browser</T>
            </div>
            <p class="text-xs text-muted-foreground">
              <T>Let Ditto control the built-in browser</T>
            </p>
          </div>
        </div>
        <ToggleSwitch
          checked={props.browserControlEnabled}
          disabled={props.browserControlBusy}
          aria-label={t(msg("Let Ditto control the built-in browser"))}
          data-testid="browser-settings-master-toggle"
          onChange={(checked) => props.onToggleBrowserControl(checked)}
        />
      </div>

      {/* Load error banner */}
      <Show when={loadError()}>
        <div
          class="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          data-testid="browser-settings-load-error"
        >
          <span>{loadError()}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadSettings()}
          >
            <T>Retry</T>
          </Button>
        </div>
      </Show>

      {/* General */}
      <SettingsGroup
        title={t(msg("General"))}
        action={
          <Show when={props.onOpenImport}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="browser-settings-import-btn"
              onClick={() => props.onOpenImport?.()}
            >
              <T>Import from your browser</T>
            </Button>
          </Show>
        }
      >
        <SettingsRow
          title={t(msg("Browser engine"))}
          description={t(
            msg(
              "Choose between System Chrome or Ditto's built-in Electron browser engine. Switches immediately when changed."
            )
          )}
          action={
            <select
              aria-label={t(msg("Browser engine"))}
              class={SELECT_CLASS}
              disabled={controlsDisabled()}
              value={settings().engine}
              data-testid="browser-settings-engine-select"
              onChange={(e) => {
                const nextEngine = e.currentTarget.value as
                  | "system-chrome"
                  | "ditto-electron"
                void patchSettings(
                  { engine: nextEngine },
                  nextEngine === "ditto-electron"
                    ? t(msg("Switched to Ditto Browser (Electron)."))
                    : t(msg("Switched to System Chrome.")),
                  e.currentTarget,
                  settings().engine
                ).then(() => {
                  if (showExtensions()) {
                    void refreshExtensions()
                  }
                })
              }}
            >
              <option value="system-chrome">{t(msg("System Chrome"))}</option>
              <option value="ditto-electron">
                {t(msg("Ditto Browser (Electron)"))}
              </option>
            </select>
          }
        />

        <SettingsRow
          title={t(msg("Web URL and link open destination"))}
          description={t(msg("Choose where web links open by default."))}
          action={
            <select
              aria-label={t(msg("Web URL and link open destination"))}
              class={SELECT_CLASS}
              disabled={controlsDisabled()}
              value={settings().webLinkOpenDestination}
              data-testid="browser-settings-web-link-dest"
              onChange={(e) =>
                void patchSettings(
                  {
                    webLinkOpenDestination: e.currentTarget.value as
                      | "ditto"
                      | "system",
                  },
                  undefined,
                  e.currentTarget,
                  settings().webLinkOpenDestination
                )
              }
            >
              <option value="ditto">{t(msg("Ditto"))}</option>
              <option value="system">{t(msg("System browser"))}</option>
            </select>
          }
        />

        <SettingsRow
          title={t(msg("Local URL open destination"))}
          description={t(
            msg("Where local development sites (localhost) open by default.")
          )}
          action={
            <select
              aria-label={t(msg("Local URL open destination"))}
              class={SELECT_CLASS}
              disabled={controlsDisabled()}
              value={settings().localUrlOpenDestination}
              data-testid="browser-settings-local-url-dest"
              onChange={(e) =>
                void patchSettings(
                  {
                    localUrlOpenDestination: e.currentTarget.value as
                      | "ditto"
                      | "system",
                  },
                  undefined,
                  e.currentTarget,
                  settings().localUrlOpenDestination
                )
              }
            >
              <option value="ditto">{t(msg("Ditto"))}</option>
              <option value="system">{t(msg("System browser"))}</option>
            </select>
          }
        />

        <SettingsRow
          title={t(msg("Show full URL"))}
          description={t(
            msg("Include the path, query, and fragment in the address bar.")
          )}
          action={
            <ToggleSwitch
              checked={settings().showFullUrl}
              disabled={controlsDisabled()}
              aria-label={t(msg("Show full URL"))}
              data-testid="browser-settings-show-full-url"
              onChange={(checked) =>
                void patchSettings({ showFullUrl: checked })
              }
            />
          }
        />

        <SettingsRow
          title={t(msg("Browsing data"))}
          description={t(
            msg(
              "Clear browsing history, site data, cache, and download history from the in-app browser."
            )
          )}
          action={
            <Show
              when={confirmClearData()}
              fallback={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={controlsDisabled()}
                  data-testid="browser-settings-clear-data-btn"
                  onClick={() => setConfirmClearData(true)}
                >
                  <T>Clear browsing data</T>
                </Button>
              }
            >
              <div class="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={controlsDisabled()}
                  data-testid="browser-settings-clear-data-confirm"
                  onClick={() => void handleClearBrowsingData()}
                >
                  <T>Confirm clear</T>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={controlsDisabled()}
                  onClick={() => setConfirmClearData(false)}
                >
                  <T>Cancel</T>
                </Button>
              </div>
            </Show>
          }
        />

        <SettingsRow
          title={t(msg("Browsing history"))}
          description={t(
            msg("View and manage pages visited in the built-in browser.")
          )}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="browser-settings-history-manage"
              onClick={() => setShowHistory((v) => !v)}
            >
              <Show when={showHistory()} fallback={<T>Manage</T>}>
                <T>Hide</T>
              </Show>
            </Button>
          }
        />

        <Show when={showHistory()}>
          <div
            class="rounded-lg border border-border/70 bg-muted/30 p-3 text-xs"
            data-testid="browser-settings-history-panel"
          >
            <div class="mb-2 flex items-center justify-between">
              <span class="font-medium text-foreground">
                {settings().browsingHistory.length} {t(msg("visited pages"))}
              </span>
              <Show when={settings().browsingHistory.length > 0}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy()}
                  onClick={() => void handleClearHistory()}
                >
                  <T>Clear history</T>
                </Button>
              </Show>
            </div>
            <Show
              when={settings().browsingHistory.length > 0}
              fallback={
                <p class="text-muted-foreground">
                  <T>No built-in browser history recorded yet.</T>
                </p>
              }
            >
              <ul class="max-h-36 space-y-1 overflow-y-auto">
                <For each={settings().browsingHistory.slice(0, 20)}>
                  {(item) => (
                    <li class="truncate text-muted-foreground">
                      <span class="font-medium text-foreground">
                        {item.title || item.origin || item.url}
                      </span>{" "}
                      <span>{item.url}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>

        <SettingsRow
          title={t(msg("Annotation screenshots"))}
          description={t(
            msg(
              "Screenshots help Ditto understand page layout, with higher token usage."
            )
          )}
          action={
            <select
              aria-label={t(msg("Annotation screenshots"))}
              class={SELECT_CLASS}
              disabled={controlsDisabled()}
              value={settings().annotationScreenshots}
              data-testid="browser-settings-annotation-screenshots"
              onChange={(e) =>
                void patchSettings(
                  {
                    annotationScreenshots: e.currentTarget.value as
                      | "always"
                      | "on_demand"
                      | "never",
                  },
                  undefined,
                  e.currentTarget,
                  settings().annotationScreenshots
                )
              }
            >
              <option value="always">{t(msg("Always include"))}</option>
              <option value="on_demand">{t(msg("On demand"))}</option>
              <option value="never">{t(msg("Never"))}</option>
            </select>
          }
        />

        <div data-testid="browser-settings-captcha-notice">
          <SettingsRow
            icon={<ShieldCheck class="h-4 w-4 text-muted-foreground" />}
            iconStyle="bare"
            title={t(msg("CAPTCHAs and verification"))}
            description={t(
              msg(
                "Ditto never solves or bypasses CAPTCHAs automatically. When a site requests verification, Ditto pauses and hands control to you."
              )
            )}
          />
        </div>
      </SettingsGroup>

      {/* Autofill and passwords */}
      <SettingsGroup title={t(msg("Autofill and passwords"))}>
        <SettingsRow
          title={t(msg("Password manager"))}
          description={t(
            msg("Manage saved website logins in Ditto's encrypted local vault.")
          )}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="browser-settings-passwords-btn"
              onClick={() => {
                if (props.onOpenPasswords) {
                  props.onOpenPasswords()
                } else {
                  setShowPasswords((v) => {
                    const next = !v
                    if (!next) setConfirmPasswordClearData(false)
                    return next
                  })
                }
              }}
            >
              <Show
                when={!props.onOpenPasswords && showPasswords()}
                fallback={<T>Manage</T>}
              >
                <T>Hide</T>
              </Show>
            </Button>
          }
        />
        <Show when={!props.onOpenPasswords && showPasswords()}>
          <div
            class="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs"
            data-testid="browser-settings-passwords-panel"
          >
            <p class="font-medium text-foreground">
              <T>Zero-secret credential handoff</T>
            </p>
            <p class="text-muted-foreground">
              <T>
                Saved logins stay inside Ditto Browser's isolated profile on
                this device (encrypted with your OS keychain). When an agent
                reaches a login form, Ditto hands off sign-in locally so raw
                passwords and one-time codes are never sent to AI models.
              </T>
            </p>
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="browser-settings-passwords-open-ext-btn"
                onClick={() => {
                  setShowExtensions(true)
                  void refreshExtensions()
                }}
              >
                <T>Manage password extensions</T>
              </Button>
              <Show
                when={confirmPasswordClearData()}
                fallback={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={controlsDisabled()}
                    data-testid="browser-settings-passwords-clear-data-btn"
                    onClick={() => setConfirmPasswordClearData(true)}
                  >
                    <T>Clear saved browser data</T>
                  </Button>
                }
              >
                <div class="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={controlsDisabled()}
                    data-testid="browser-settings-passwords-clear-data-confirm"
                    onClick={() => void handleClearBrowsingData()}
                  >
                    <T>Confirm clear</T>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={controlsDisabled()}
                    data-testid="browser-settings-passwords-clear-data-cancel"
                    onClick={() => setConfirmPasswordClearData(false)}
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              </Show>
            </div>
          </div>
        </Show>
        <SettingsRow
          title={t(msg("Contact info"))}
          description={t(
            msg(
              "Stored locally inside Ditto Browser's profile; never uploaded to cloud servers."
            )
          )}
        />
      </SettingsGroup>

      {/* Extensions */}
      <SettingsGroup title={t(msg("Extensions"))}>
        <SettingsRow
          title={t(msg("Extension manager"))}
          description={t(
            msg(
              "Configure the Ditto Companion extension and built-in browser extensions."
            )
          )}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="browser-settings-extensions-btn"
              onClick={() => {
                if (props.onOpenExtensions) {
                  props.onOpenExtensions()
                } else {
                  const next = !showExtensions()
                  setShowExtensions(next)
                  if (next) {
                    void refreshExtensions()
                  }
                }
              }}
            >
              <Show
                when={!props.onOpenExtensions && showExtensions()}
                fallback={<T>Manage</T>}
              >
                <T>Hide</T>
              </Show>
            </Button>
          }
        />
        <Show when={!props.onOpenExtensions && showExtensions()}>
          <div
            class="space-y-2.5 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs"
            data-testid="browser-settings-extensions-panel"
          >
            <Show when={settings().engine !== "ditto-electron"}>
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/60 p-2">
                <p class="text-muted-foreground">
                  <T>
                    Built-in extensions load in Ditto Browser (Electron). Switch
                    engines to load unpacked Chromium extensions directly inside
                    Ditto.
                  </T>
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={controlsDisabled()}
                  data-testid="browser-settings-extensions-switch-engine-btn"
                  onClick={() =>
                    void patchSettings(
                      { engine: "ditto-electron" },
                      t(msg("Switched to Ditto Browser (Electron)."))
                    ).then(() => refreshExtensions())
                  }
                >
                  <T>Use Ditto Browser (Electron)</T>
                </Button>
              </div>
            </Show>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-medium text-foreground">
                {extensions().length} {t(msg("loaded extensions"))}
              </span>
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    controlsDisabled() ||
                    settings().engine !== "ditto-electron" ||
                    !api()?.openChromeWebStore
                  }
                  data-testid="browser-settings-extensions-open-store-btn"
                  onClick={() => void handleOpenChromeWebStore()}
                >
                  Chrome Web Store
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    controlsDisabled() ||
                    settings().engine !== "ditto-electron" ||
                    !api()?.loadUnpackedExtension
                  }
                  data-testid="browser-settings-extensions-load-btn"
                  onClick={() => void handleLoadUnpackedExtension()}
                >
                  <T>Load unpacked...</T>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={extensionsLoading() || !api()?.listExtensions}
                  data-testid="browser-settings-extensions-refresh-btn"
                  onClick={() => void refreshExtensions()}
                >
                  <T>Refresh</T>
                </Button>
              </div>
            </div>
            <Show
              when={
                settings().engine === "ditto-electron" &&
                Boolean(api()?.installWebStoreExtension)
              }
            >
              <form
                class="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void handleInstallWebStoreExtension()
                }}
              >
                <input
                  type="text"
                  class="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  placeholder="Chrome Web Store URL or extension ID"
                  value={webStoreInput()}
                  disabled={controlsDisabled()}
                  data-testid="browser-settings-extensions-webstore-input"
                  onInput={(e) => setWebStoreInput(e.currentTarget.value)}
                />
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  disabled={controlsDisabled() || !webStoreInput().trim()}
                  data-testid="browser-settings-extensions-webstore-install-btn"
                >
                  <T>Install</T>
                </Button>
              </form>
            </Show>
            <Show when={extensionsError()}>
              {(err) => <p class="text-destructive">{err()}</p>}
            </Show>
            <Show
              when={extensions().length > 0}
              fallback={
                <p class="text-muted-foreground">
                  <Show
                    when={!extensionsLoading()}
                    fallback={<T>Loading extensions...</T>}
                  >
                    <T>No built-in browser extensions loaded yet.</T>
                  </Show>
                </p>
              }
            >
              <ul class="max-h-40 space-y-1.5 overflow-y-auto">
                <For each={extensions()}>
                  {(ext) => (
                    <li
                      class="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/50 px-2.5 py-1.5"
                      data-testid={`browser-extension-row-${ext.id}`}
                    >
                      <div class="min-w-0">
                        <div class="truncate font-medium text-foreground">
                          {ext.name || ext.id}
                          <Show when={ext.version}>
                            <span class="ml-1.5 font-normal text-muted-foreground">
                              v{ext.version}
                            </span>
                          </Show>
                        </div>
                        <div class="truncate font-mono text-[11px] text-muted-foreground">
                          {ext.id}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={controlsDisabled() || !api()?.removeExtension}
                        data-testid={`browser-extension-remove-${ext.id}`}
                        onClick={() => void handleRemoveExtension(ext.id)}
                      >
                        <T>Remove</T>
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>
      </SettingsGroup>

      {/* Downloads */}
      <SettingsGroup title={t(msg("Downloads"))}>
        <SettingsRow
          title={t(msg("Download location"))}
          description={downloadLocationLabel()}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={controlsDisabled() || !api()?.pickDownloadDirectory}
              data-testid="browser-settings-download-location-btn"
              onClick={() => void handlePickDownloadDir()}
            >
              <T>Change</T>
            </Button>
          }
        />

        <SettingsRow
          title={t(msg("Ask where to save downloads"))}
          description={t(
            msg(
              "Show a save dialog for downloads you start in the built-in browser."
            )
          )}
          action={
            <ToggleSwitch
              checked={settings().askWhereToSaveDownloads}
              disabled={controlsDisabled()}
              aria-label={t(msg("Ask where to save downloads"))}
              data-testid="browser-settings-ask-save"
              onChange={(checked) =>
                void patchSettings({ askWhereToSaveDownloads: checked })
              }
            />
          }
        />

        <SettingsRow
          title={t(msg("Download history"))}
          description={t(
            msg("View and manage files downloaded from the built-in browser.")
          )}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="browser-settings-downloads-manage"
              onClick={() => setShowDownloads((v) => !v)}
            >
              <Show when={showDownloads()} fallback={<T>Manage</T>}>
                <T>Hide</T>
              </Show>
            </Button>
          }
        />

        <Show when={showDownloads()}>
          <div
            class="rounded-lg border border-border/70 bg-muted/30 p-3 text-xs"
            data-testid="browser-settings-downloads-panel"
          >
            <div class="mb-2 flex items-center justify-between">
              <span class="font-medium text-foreground">
                {settings().downloadHistory.length} {t(msg("downloads"))}
              </span>
              <Show when={settings().downloadHistory.length > 0}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy()}
                  onClick={() => void handleClearDownloads()}
                >
                  <T>Clear downloads</T>
                </Button>
              </Show>
            </div>
            <Show
              when={settings().downloadHistory.length > 0}
              fallback={
                <p class="text-muted-foreground">
                  <T>No downloads recorded yet.</T>
                </p>
              }
            >
              <ul class="max-h-36 space-y-1 overflow-y-auto">
                <For each={settings().downloadHistory.slice(0, 20)}>
                  {(item) => (
                    <li class="truncate text-muted-foreground">
                      <span class="font-medium text-foreground">
                        {item.filename}
                      </span>{" "}
                      <span>{item.origin || item.path}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>
      </SettingsGroup>

      <details class="group">
        <summary class="cursor-pointer py-3 text-sm font-medium">
          <T>Advanced browser permissions and developer mode</T>
        </summary>
        <SettingsGroup title={t(msg("Browser permissions"))}>
          <SettingsRow
            title={t(msg("Site settings"))}
            description={t(
              msg(
                "Camera, microphone, and notification prompts are enforced per site inside the built-in browser."
              )
            )}
          />

          <SettingsRow
            title={t(msg("History"))}
            description={t(
              msg(
                "Choose whether Ditto can access your built-in browser history."
              )
            )}
            action={
              <select
                aria-label={t(msg("History"))}
                class={SELECT_CLASS}
                disabled={controlsDisabled()}
                value={settings().historyAccess}
                data-testid="browser-settings-history-access"
                onChange={(e) =>
                  void patchSettings(
                    {
                      historyAccess: e.currentTarget.value as
                        | "always_ask"
                        | "allow"
                        | "deny",
                    },
                    undefined,
                    e.currentTarget,
                    settings().historyAccess
                  )
                }
              >
                <option value="always_ask">{t(msg("Always ask"))}</option>
                <option value="allow">{t(msg("Always allow"))}</option>
                <option value="deny">{t(msg("Block"))}</option>
              </select>
            }
          />

          <SettingsRow
            title={t(msg("Use site tools by default"))}
            description={t(
              msg(
                "Allow Ditto to discover and call tools provided by websites, including WebMCP, unless you set a different permission for a site."
              )
            )}
            action={
              <ToggleSwitch
                checked={settings().useSiteToolsByDefault}
                disabled={controlsDisabled()}
                aria-label={t(msg("Use site tools by default"))}
                data-testid="browser-settings-webmcp-toggle"
                onChange={(checked) =>
                  void patchSettings({ useSiteToolsByDefault: checked })
                }
              />
            }
          />

          {/* Website permissions matrix */}
          <div
            class="space-y-2.5 pt-2"
            data-testid="browser-website-permissions"
          >
            <div class="flex items-center justify-between gap-2">
              <div>
                <div class="text-sm font-medium text-foreground">
                  <T>Website permissions</T>
                </div>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Choose default permissions and add exceptions for specific
                    websites.
                  </T>
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="browser-permissions-add-btn"
                onClick={() => setShowAddSite((v) => !v)}
              >
                <Plus class="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                <T>Add</T>
              </Button>
            </div>

            <Show when={showAddSite()}>
              <div
                class="space-y-2.5 rounded-lg border border-border/80 bg-card/80 p-3"
                data-testid="browser-permissions-add-form"
              >
                <Input
                  placeholder={t(msg("example.com or *.example.com"))}
                  value={newPattern()}
                  data-testid="browser-permissions-pattern-input"
                  onInput={(e) => setNewPattern(e.currentTarget.value)}
                />
                <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <label class="space-y-1 text-xs">
                    <span class="text-muted-foreground">
                      <T>Browsing</T>
                    </span>
                    <select
                      class={`${SELECT_CLASS} w-full`}
                      value={newRuleBrowsing()}
                      onChange={(e) =>
                        setNewRuleBrowsing(
                          e.currentTarget.value as DesktopBrowserPermissionMode
                        )
                      }
                    >
                      <option value="allow">{t(msg("Always allow"))}</option>
                      <option value="ask">{t(msg("Requires approval"))}</option>
                      <option value="deny">{t(msg("Block"))}</option>
                    </select>
                  </label>
                  <label class="space-y-1 text-xs">
                    <span class="text-muted-foreground">
                      <T>Downloads</T>
                    </span>
                    <select
                      class={`${SELECT_CLASS} w-full`}
                      value={newRuleDownloads()}
                      onChange={(e) =>
                        setNewRuleDownloads(
                          e.currentTarget.value as DesktopBrowserPermissionMode
                        )
                      }
                    >
                      <option value="allow">{t(msg("Always allow"))}</option>
                      <option value="ask">{t(msg("Requires approval"))}</option>
                      <option value="deny">{t(msg("Block"))}</option>
                    </select>
                  </label>
                  <label class="space-y-1 text-xs">
                    <span class="text-muted-foreground">
                      <T>Uploads</T>
                    </span>
                    <select
                      class={`${SELECT_CLASS} w-full`}
                      value={newRuleUploads()}
                      onChange={(e) =>
                        setNewRuleUploads(
                          e.currentTarget.value as DesktopBrowserPermissionMode
                        )
                      }
                    >
                      <option value="allow">{t(msg("Always allow"))}</option>
                      <option value="ask">{t(msg("Requires approval"))}</option>
                      <option value="deny">{t(msg("Block"))}</option>
                    </select>
                  </label>
                  <label class="space-y-1 text-xs">
                    <span class="text-muted-foreground">
                      <T>Posting</T>
                    </span>
                    <select
                      class={`${SELECT_CLASS} w-full`}
                      value={newRulePosting()}
                      onChange={(e) =>
                        setNewRulePosting(
                          e.currentTarget.value as DesktopBrowserPermissionMode
                        )
                      }
                    >
                      <option value="allow">{t(msg("Always allow"))}</option>
                      <option value="ask">{t(msg("Requires approval"))}</option>
                      <option value="deny">{t(msg("Block"))}</option>
                    </select>
                  </label>
                </div>
                <div class="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAddSite(false)}
                  >
                    <T>Cancel</T>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={controlsDisabled() || !newPattern().trim()}
                    data-testid="browser-permissions-save-site"
                    onClick={() =>
                      void upsertSiteRule({
                        pattern: newPattern().trim(),
                        browsing: newRuleBrowsing(),
                        downloads: newRuleDownloads(),
                        uploads: newRuleUploads(),
                        posting: newRulePosting(),
                      })
                    }
                  >
                    <T>Save site</T>
                  </Button>
                </div>
              </div>
            </Show>

            <div class="overflow-x-auto rounded-lg border border-border/70">
              <table class="w-full text-left text-xs">
                <thead class="border-b border-border/70 bg-muted/40 text-muted-foreground">
                  <tr>
                    <th class="px-3 py-2 font-medium">
                      <T>Site or pattern</T>
                    </th>
                    <th class="px-2 py-2 font-medium">
                      <T>Browsing</T>
                    </th>
                    <th class="px-2 py-2 font-medium">
                      <T>Downloads</T>
                    </th>
                    <th class="px-2 py-2 font-medium">
                      <T>Uploads</T>
                    </th>
                    <th class="px-2 py-2 font-medium">
                      <T>Posting</T>
                    </th>
                    <th class="w-8 px-2 py-2" />
                  </tr>
                </thead>
                <tbody class="divide-y divide-border/60">
                  <tr data-testid="browser-permissions-default-row">
                    <td class="px-3 py-2 font-medium text-foreground">
                      <T>Default</T>
                    </td>
                    <td class="px-2 py-2">
                      <select
                        aria-label={t(msg("Default browsing permission"))}
                        class={SELECT_CLASS}
                        disabled={controlsDisabled()}
                        value={settings().defaultPermissions.browsing}
                        onChange={(e) =>
                          updateDefaultPermission(
                            "browsing",
                            e.currentTarget
                              .value as DesktopBrowserPermissionMode,
                            e.currentTarget
                          )
                        }
                      >
                        <option value="allow">{t(msg("Always allow"))}</option>
                        <option value="ask">
                          {t(msg("Requires approval"))}
                        </option>
                        <option value="deny">{t(msg("Block"))}</option>
                      </select>
                    </td>
                    <td class="px-2 py-2">
                      <select
                        aria-label={t(msg("Default downloads permission"))}
                        class={SELECT_CLASS}
                        disabled={controlsDisabled()}
                        value={settings().defaultPermissions.downloads}
                        onChange={(e) =>
                          updateDefaultPermission(
                            "downloads",
                            e.currentTarget
                              .value as DesktopBrowserPermissionMode,
                            e.currentTarget
                          )
                        }
                      >
                        <option value="allow">{t(msg("Always allow"))}</option>
                        <option value="ask">
                          {t(msg("Requires approval"))}
                        </option>
                        <option value="deny">{t(msg("Block"))}</option>
                      </select>
                    </td>
                    <td class="px-2 py-2">
                      <select
                        aria-label={t(msg("Default uploads permission"))}
                        class={SELECT_CLASS}
                        disabled={controlsDisabled()}
                        value={settings().defaultPermissions.uploads}
                        onChange={(e) =>
                          updateDefaultPermission(
                            "uploads",
                            e.currentTarget
                              .value as DesktopBrowserPermissionMode,
                            e.currentTarget
                          )
                        }
                      >
                        <option value="allow">{t(msg("Always allow"))}</option>
                        <option value="ask">
                          {t(msg("Requires approval"))}
                        </option>
                        <option value="deny">{t(msg("Block"))}</option>
                      </select>
                    </td>
                    <td class="px-2 py-2">
                      <select
                        aria-label={t(msg("Default posting permission"))}
                        class={SELECT_CLASS}
                        disabled={controlsDisabled()}
                        value={settings().defaultPermissions.posting}
                        onChange={(e) =>
                          updateDefaultPermission(
                            "posting",
                            e.currentTarget
                              .value as DesktopBrowserPermissionMode,
                            e.currentTarget
                          )
                        }
                      >
                        <option value="allow">{t(msg("Always allow"))}</option>
                        <option value="ask">
                          {t(msg("Requires approval"))}
                        </option>
                        <option value="deny">{t(msg("Block"))}</option>
                      </select>
                    </td>
                    <td class="px-2 py-2" />
                  </tr>

                  <For each={settings().sitePermissions}>
                    {(rule) => (
                      <tr
                        data-testid={`browser-permissions-row-${rule.pattern}`}
                      >
                        <td class="px-3 py-2 font-mono text-foreground">
                          {rule.pattern}
                        </td>
                        <td class="px-2 py-2">
                          <select
                            aria-label={`${rule.pattern} browsing`}
                            class={SELECT_CLASS}
                            disabled={controlsDisabled()}
                            value={rule.browsing}
                            onChange={(e) =>
                              void upsertSiteRule(
                                {
                                  ...rule,
                                  browsing: e.currentTarget
                                    .value as DesktopBrowserPermissionMode,
                                },
                                e.currentTarget,
                                rule.browsing
                              )
                            }
                          >
                            <option value="allow">
                              {t(msg("Always allow"))}
                            </option>
                            <option value="ask">
                              {t(msg("Requires approval"))}
                            </option>
                            <option value="deny">{t(msg("Block"))}</option>
                          </select>
                        </td>
                        <td class="px-2 py-2">
                          <select
                            aria-label={`${rule.pattern} downloads`}
                            class={SELECT_CLASS}
                            disabled={controlsDisabled()}
                            value={rule.downloads}
                            onChange={(e) =>
                              void upsertSiteRule(
                                {
                                  ...rule,
                                  downloads: e.currentTarget
                                    .value as DesktopBrowserPermissionMode,
                                },
                                e.currentTarget,
                                rule.downloads
                              )
                            }
                          >
                            <option value="allow">
                              {t(msg("Always allow"))}
                            </option>
                            <option value="ask">
                              {t(msg("Requires approval"))}
                            </option>
                            <option value="deny">{t(msg("Block"))}</option>
                          </select>
                        </td>
                        <td class="px-2 py-2">
                          <select
                            aria-label={`${rule.pattern} uploads`}
                            class={SELECT_CLASS}
                            disabled={controlsDisabled()}
                            value={rule.uploads}
                            onChange={(e) =>
                              void upsertSiteRule(
                                {
                                  ...rule,
                                  uploads: e.currentTarget
                                    .value as DesktopBrowserPermissionMode,
                                },
                                e.currentTarget,
                                rule.uploads
                              )
                            }
                          >
                            <option value="allow">
                              {t(msg("Always allow"))}
                            </option>
                            <option value="ask">
                              {t(msg("Requires approval"))}
                            </option>
                            <option value="deny">{t(msg("Block"))}</option>
                          </select>
                        </td>
                        <td class="px-2 py-2">
                          <select
                            aria-label={`${rule.pattern} posting`}
                            class={SELECT_CLASS}
                            disabled={controlsDisabled()}
                            value={rule.posting}
                            onChange={(e) =>
                              void upsertSiteRule(
                                {
                                  ...rule,
                                  posting: e.currentTarget
                                    .value as DesktopBrowserPermissionMode,
                                },
                                e.currentTarget,
                                rule.posting
                              )
                            }
                          >
                            <option value="allow">
                              {t(msg("Always allow"))}
                            </option>
                            <option value="ask">
                              {t(msg("Requires approval"))}
                            </option>
                            <option value="deny">{t(msg("Block"))}</option>
                          </select>
                        </td>
                        <td class="px-2 py-2 text-right">
                          <button
                            ref={removesListItem}
                            type="button"
                            class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                            aria-label={t(msg("Remove website permission"))}
                            data-testid={`browser-permissions-remove-${rule.pattern}`}
                            onClick={() => void removeSiteRule(rule.pattern)}
                          >
                            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
            <p class="text-[11px] text-muted-foreground">
              <T>
                Only sites with custom permissions appear here. Adding a social
                site such as x.com or instagram.com with Posting set to Always
                allow enables unattended local posting on that site (subject to
                each platform's automation rules); sign-in, 2FA, security
                settings, and password fields still require confirmation.
              </T>
            </p>
          </div>
        </SettingsGroup>

        {/* Developer mode */}
        <SettingsGroup title={t(msg("Developer mode"))}>
          <div
            class="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5"
            data-testid="browser-settings-developer-mode"
          >
            <div class="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle class="h-3.5 w-3.5" aria-hidden="true" />
              <T>Elevated risk</T>
            </div>
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 space-y-0.5">
                <div class="text-sm font-medium text-foreground">
                  <T>Enable full CDP access</T>
                </div>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Allow Ditto to use full Chrome DevTools Protocol (CDP)
                    access in connected Browser Use sessions. Full CDP access
                    lets Ditto inspect and control sensitive browser internals
                    that may put your data at risk.
                  </T>
                </p>
              </div>
              <ToggleSwitch
                checked={settings().developerFullCdp}
                disabled={controlsDisabled()}
                aria-label={t(msg("Enable full CDP access"))}
                data-testid="browser-settings-full-cdp-toggle"
                onChange={(checked) =>
                  void patchSettings({ developerFullCdp: checked })
                }
              />
            </div>
          </div>
        </SettingsGroup>
      </details>
    </div>
  )
}

export default BrowserSettingsSection
