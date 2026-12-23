import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import {
  AlertTriangle,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import type {
  DesktopBrowserImportCategories,
  DesktopBrowserImportDiscovery,
  DesktopBrowserImportExtension,
  DesktopBrowserImportProfile,
  DesktopBrowserImportProgress,
  DesktopBrowserImportResult,
  DesktopBrowserImportStatus,
} from "@/types/desktop"

interface DesktopBrowserImportProps {
  /** Compact mode when rendered inside the Local Browser slide-over drawer. */
  embedded?: boolean
}

const DEFAULT_CATEGORIES: DesktopBrowserImportCategories = {
  cookies: true,
  bookmarks: true,
  history: true,
  passwords: false,
  extensions: true,
}

function profileInitials(profile: DesktopBrowserImportProfile): string {
  const source = (
    profile.displayName ||
    profile.email ||
    profile.browserName ||
    "?"
  ).trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}

/**
 * One-click local browser profile importer (P4c, DITTO-3260).
 *
 * Imports cookies (decrypted locally and injected over the P4b CDP pipe),
 * bookmarks, browsing history, saved passwords (re-encrypted locally into
 * Ditto's isolated profile, never written as plaintext CSV), and Chrome Web
 * Store extension install links from Chrome, Brave, Arc, or Edge.
 */
export default function DesktopBrowserImport(props: DesktopBrowserImportProps) {
  const t = useT()
  const localComputersFlag = useFeature(FLAG_LOCAL_COMPUTERS)
  const { showConfirmationDialog } = useConfirmationDialog()

  const api = () =>
    typeof window !== "undefined"
      ? window.dittoDesktop?.localBrowser
      : undefined

  const isAvailable = createMemo(
    () =>
      localComputersFlag() &&
      Boolean(api()?.discoverImportProfiles) &&
      Boolean(api()?.runImport)
  )

  const [discovery, setDiscovery] =
    createSignal<DesktopBrowserImportDiscovery | null>(null)
  const [importStatus, setImportStatus] =
    createSignal<DesktopBrowserImportStatus | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [selectedProfileId, setSelectedProfileId] = createSignal<string>("")
  const [categories, setCategories] =
    createSignal<DesktopBrowserImportCategories>({ ...DEFAULT_CATEGORIES })
  const [consentChecked, setConsentChecked] = createSignal(false)
  const [importing, setImporting] = createSignal(false)
  const [clearing, setClearing] = createSignal(false)
  const [launchingBrowser, setLaunchingBrowser] = createSignal(false)
  const [openingExtId, setOpeningExtId] = createSignal<string | null>(null)
  const [openingFda, setOpeningFda] = createSignal(false)
  const [accessRechecked, setAccessRechecked] = createSignal(false)
  const [progress, setProgress] =
    createSignal<DesktopBrowserImportProgress | null>(null)
  const [lastResult, setLastResult] =
    createSignal<DesktopBrowserImportResult | null>(null)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [errorCode, setErrorCode] = createSignal<string | null>(null)

  const profiles = createMemo(() => discovery()?.profiles ?? [])

  const selectedProfile = createMemo(
    () => profiles().find((p) => p.id === selectedProfileId()) ?? null
  )

  const isSafariSelected = createMemo(
    () => selectedProfile()?.browserId === "safari"
  )

  const selectedRequiresFullDiskAccess = createMemo(
    () =>
      Boolean(selectedProfile()?.requiresFullDiskAccess) ||
      errorCode() === "full_disk_access_required"
  )

  const selectedRequiresBrowserAccess = createMemo(
    () =>
      Boolean(selectedProfile()?.requiresBrowserDataAccess) ||
      errorCode() === "browser_data_access_required"
  )

  const needsKeychainPrompt = createMemo(() => {
    const profile = selectedProfile()
    if (!profile) return false
    const isWin = discovery()?.platform === "win32"
    if (!isWin && !profile.keychainService) return false
    if (isWin && profile.browserId === "safari") return false
    const cats = categories()
    return (
      (cats.cookies && profile.available.cookies) ||
      (cats.passwords && profile.available.passwords)
    )
  })

  const effectiveCategories = createMemo<DesktopBrowserImportCategories>(() => {
    const profile = selectedProfile()
    const cats = categories()
    if (!profile) {
      return {
        cookies: false,
        bookmarks: false,
        history: false,
        passwords: false,
        extensions: false,
      }
    }
    return {
      cookies: cats.cookies && profile.available.cookies,
      bookmarks: cats.bookmarks && profile.available.bookmarks,
      history: cats.history && profile.available.history,
      passwords: cats.passwords && profile.available.passwords,
      extensions: cats.extensions && profile.available.extensions,
    }
  })

  const selectedCategoryCount = createMemo(() => {
    const eff = effectiveCategories()
    return Object.values(eff).filter(Boolean).length
  })

  const extensionsToShow = createMemo<DesktopBrowserImportExtension[]>(() => {
    const resultExts = lastResult()?.extensions
    if (resultExts && resultExts.length > 0) return resultExts
    return importStatus()?.extensions ?? []
  })

  let refreshSeq = 0
  // Set when we send the user to System Settings, so returning rechecks once.
  let recheckOnFocus = false
  let accessGuidance: HTMLDivElement | undefined

  const refresh = async () => {
    const browserApi = api()
    if (!browserApi?.discoverImportProfiles || !isAvailable()) return
    const seq = ++refreshSeq
    setLoading(true)
    setErrorMessage(null)
    setErrorCode(null)
    try {
      const [discSettled, statusSettled] = await Promise.allSettled([
        browserApi.discoverImportProfiles(),
        browserApi.importStatus
          ? browserApi.importStatus()
          : Promise.resolve(undefined),
      ])
      if (seq !== refreshSeq) return

      if (discSettled.status === "fulfilled" && discSettled.value?.ok) {
        const discVal = discSettled.value.value
        const currentId = selectedProfileId()
        const prevMatch = discovery()?.profiles.find((p) => p.id === currentId)
        setDiscovery(discVal)
        const existingMatch = discVal.profiles.find((p) => p.id === currentId)
        if (!existingMatch) {
          // Allowing access can reveal real profiles in place of the placeholder.
          const first =
            discVal.profiles.find(
              (p) => p.browserId === prevMatch?.browserId
            ) ?? discVal.profiles[0]
          if (first) {
            selectProfile(first)
          } else {
            setSelectedProfileId("")
            setConsentChecked(false)
            setCategories({ ...DEFAULT_CATEGORIES })
          }
        } else if (
          (prevMatch?.requiresFullDiskAccess &&
            !existingMatch.requiresFullDiskAccess) ||
          (prevMatch?.requiresBrowserDataAccess &&
            !existingMatch.requiresBrowserDataAccess)
        ) {
          selectProfile(existingMatch)
        } else {
          const prevCats = categories()
          const nextCats: DesktopBrowserImportCategories = {
            cookies: existingMatch.available.cookies && prevCats.cookies,
            bookmarks: existingMatch.available.bookmarks && prevCats.bookmarks,
            history: existingMatch.available.history && prevCats.history,
            passwords: existingMatch.available.passwords && prevCats.passwords,
            extensions:
              existingMatch.available.extensions && prevCats.extensions,
          }
          const changed =
            nextCats.cookies !== prevCats.cookies ||
            nextCats.bookmarks !== prevCats.bookmarks ||
            nextCats.history !== prevCats.history ||
            nextCats.passwords !== prevCats.passwords ||
            nextCats.extensions !== prevCats.extensions
          if (changed) {
            setCategories(nextCats)
            setConsentChecked(false)
          }
        }
      } else {
        setDiscovery(null)
        const errDetail =
          discSettled.status === "fulfilled" &&
          discSettled.value &&
          !discSettled.value.ok &&
          discSettled.value.error
            ? discSettled.value.error
            : t(msg("Could not scan installed browser profiles."))
        setErrorMessage(errDetail)
      }

      if (statusSettled.status === "fulfilled" && statusSettled.value?.ok) {
        setImportStatus(statusSettled.value.value)
      }
    } finally {
      if (seq === refreshSeq) {
        setLoading(false)
      }
    }
  }

  // Solid 2 createEffect(compute, effect) tracks isAvailable and runs the callback on transitions.
  createEffect(isAvailable, (available) => {
    if (available) {
      void refresh()
    }
  })

  onSettled(() => {
    const browserApi = api()
    if (!browserApi?.onImportProgress) return
    const dispose = browserApi.onImportProgress((next) => {
      setProgress(next)
    })
    return () => dispose()
  })

  const recheckAccess = async () => {
    recheckOnFocus = false
    await refresh()
    setAccessRechecked(true)
  }

  onSettled(() => {
    const onFocus = () => {
      if (recheckOnFocus && !importing() && !clearing()) void recheckAccess()
    }
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  })

  const selectProfile = (profile: DesktopBrowserImportProfile) => {
    setSelectedProfileId(profile.id)
    setConsentChecked(false)
    setErrorMessage(null)
    setErrorCode(null)
    setAccessRechecked(false)
    setCategories({
      cookies: profile.available.cookies,
      bookmarks: profile.available.bookmarks,
      history: profile.available.history,
      passwords: false,
      extensions: profile.available.extensions,
    })
  }

  const toggleCategory = (key: keyof DesktopBrowserImportCategories) => {
    setCategories((prev) => ({ ...prev, [key]: !prev[key] }))
    setConsentChecked(false)
  }

  const openFilesAndFoldersSettings = async () => {
    const browserApi = api()
    if (!browserApi?.openFilesAndFoldersSettings || openingFda()) return
    const failed = () =>
      toast.error(
        t(
          msg(
            "Could not open System Settings. Open Privacy & Security › Files & Folders manually."
          )
        )
      )
    setOpeningFda(true)
    try {
      const res = await browserApi.openFilesAndFoldersSettings()
      if (res.ok) recheckOnFocus = true
      else failed()
    } catch {
      failed()
    } finally {
      setOpeningFda(false)
    }
  }

  const openFullDiskAccessSettings = async () => {
    const browserApi = api()
    if (!browserApi?.openFullDiskAccessSettings || openingFda()) return
    setOpeningFda(true)
    try {
      const res = await browserApi.openFullDiskAccessSettings()
      if (!res.ok) {
        toast.error(
          res.error ||
            t(
              msg(
                "Could not open System Settings. Open Privacy & Security › Full Disk Access manually."
              )
            )
        )
      }
    } catch {
      toast.error(
        t(
          msg(
            "Could not open System Settings. Open Privacy & Security › Full Disk Access manually."
          )
        )
      )
    } finally {
      setOpeningFda(false)
    }
  }

  const runImport = async () => {
    const browserApi = api()
    const profile = selectedProfile()
    if (
      !browserApi?.runImport ||
      !profile ||
      selectedRequiresFullDiskAccess() ||
      selectedRequiresBrowserAccess() ||
      importing() ||
      clearing() ||
      !consentChecked() ||
      selectedCategoryCount() === 0
    ) {
      return
    }
    setImporting(true)
    setErrorMessage(null)
    setErrorCode(null)
    setProgress({
      phase: "copying",
      percent: 5,
      detail: t(msg("Preparing local import…")),
    })
    try {
      const res = await browserApi.runImport({
        profileId: profile.id,
        consentConfirmed: true,
        categories: effectiveCategories(),
      })
      if (!res.ok) {
        const rawCode = res.code ?? null
        const isFileError = rawCode === "EPERM" || rawCode === "EACCES"
        // Desktop builds without the Settings shortcut report the refused
        // copy as a plain EPERM. Newer builds return a dedicated code.
        const code =
          rawCode === "EPERM" &&
          !browserApi.openFilesAndFoldersSettings &&
          res.error?.includes("copyfile") &&
          discovery()?.platform === "darwin" &&
          profile.browserId !== "safari"
            ? "browser_data_access_required"
            : rawCode
        setErrorCode(code)
        // The permission steps replace the form, so no separate error is needed.
        if (code === "browser_data_access_required") {
          setAccessRechecked(false)
          // The shorter steps can land above the button that was just clicked.
          requestAnimationFrame(() =>
            accessGuidance?.scrollIntoView?.({ block: "center" })
          )
          return
        }
        const errText =
          code === "full_disk_access_required"
            ? t(
                msg(
                  "Safari import requires macOS Full Disk Access. Open System Settings › Privacy & Security › Full Disk Access, enable Ditto, then rescan and try again."
                )
              )
            : code === "keychain_denied"
              ? t(
                  msg(
                    "Keychain access was cancelled. Choose Allow when macOS prompts to import encrypted items."
                  )
                )
              : code === "keychain_not_found"
                ? t(
                    msg(
                      "Could not find this browser's Safe Storage key in macOS Keychain. Open that browser once and try again."
                    )
                  )
                : code === "wrong_key"
                  ? discovery()?.platform === "win32"
                    ? t(
                        msg(
                          "Could not decrypt encrypted items with this profile's saved encryption key."
                        )
                      )
                    : t(
                        msg(
                          "Could not decrypt encrypted items with the Keychain key for this profile."
                        )
                      )
                  : code === "unsupported_target_keychain"
                    ? t(
                        msg(
                          "Saved password import requires a supported browser target (Chrome, Brave, or Edge)."
                        )
                      )
                    : (!isFileError && res.error) ||
                      t(msg("Browser import did not complete. Try again."))
        setErrorMessage(errText)
        toast.error(errText)
        return
      }
      setLastResult(res.value)
      toast.success(
        t(msg("Imported {{browser}} ({{profile}}) into Ditto Browser."), {
          browser: res.value.source.browserName,
          profile: res.value.source.displayName,
        })
      )
      const refreshedStatus = await browserApi
        .importStatus?.()
        .catch(() => null)
      if (refreshedStatus?.ok) {
        setImportStatus(refreshedStatus.value)
      }
    } catch {
      const msgText = t(msg("Browser import failed unexpectedly. Try again."))
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }

  const executeClear = async () => {
    const browserApi = api()
    if (!browserApi?.clearImportedData || clearing() || importing()) return
    setClearing(true)
    setErrorMessage(null)
    try {
      const res = await browserApi.clearImportedData()
      if (!res.ok) {
        const errText =
          res.error || t(msg("Could not clear imported browser data."))
        setErrorMessage(errText)
        toast.error(errText)
        return
      }
      setLastResult(null)
      toast.success(
        t(
          msg(
            "Cleared imported data ({{cookies}} cookies, {{bookmarks}} bookmarks, {{history}} history items, {{passwords}} passwords)."
          ),
          {
            cookies: res.value.cleared.cookies,
            bookmarks: res.value.cleared.bookmarks,
            history: res.value.cleared.historyUrls,
            passwords: res.value.cleared.passwords,
          }
        )
      )
      const refreshedStatus = await browserApi
        .importStatus?.()
        .catch(() => null)
      if (refreshedStatus?.ok) {
        setImportStatus(refreshedStatus.value)
      }
    } catch {
      const msgText = t(msg("Could not clear imported browser data."))
      setErrorMessage(msgText)
      toast.error(msgText)
    } finally {
      setClearing(false)
    }
  }

  const confirmClear = () => {
    showConfirmationDialog({
      title: t(msg("Clear imported browser data?")),
      content: t(
        msg(
          "This removes cookies, bookmarks, history, saved passwords, and extension recommendations imported into Ditto's browser profile. Sites you signed into directly in Ditto Browser and your original Safari/Chrome/Brave/Arc/Edge profile are left untouched."
        )
      ),
      confirmLabel: t(msg("Clear imported data")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        void executeClear()
      },
    })
  }

  const openExtensionStore = async (extensionId: string) => {
    const browserApi = api()
    if (!browserApi?.openExtensionInstallPage || openingExtId()) return
    setOpeningExtId(extensionId)
    try {
      const res = await browserApi.openExtensionInstallPage(extensionId)
      if (!res.ok) {
        toast.error(
          res.error ||
            t(msg("Could not open the Chrome Web Store page in Ditto Browser."))
        )
      }
    } catch {
      toast.error(
        t(msg("Could not open the Chrome Web Store page in Ditto Browser."))
      )
    } finally {
      setOpeningExtId(null)
    }
  }

  const openDittoBrowser = async () => {
    const browserApi = api()
    if (!browserApi?.launch || launchingBrowser()) return
    setLaunchingBrowser(true)
    try {
      const res = await browserApi.launch()
      if (!res.ok) {
        toast.error(res.error || t(msg("Could not open Ditto Browser.")))
      }
    } catch {
      toast.error(t(msg("Could not open Ditto Browser.")))
    } finally {
      setLaunchingBrowser(false)
    }
  }

  const summaryCounts = createMemo(
    () => lastResult()?.counts ?? importStatus()?.lastCounts ?? null
  )

  return (
    <Show when={isAvailable()}>
      <SettingsGroup
        title={t(msg("Import from your browser"))}
        description={t(
          msg(
            "Bring bookmarks and history from Safari, or cookies, bookmarks, history, saved passwords, and Chrome Web Store extensions from Chrome, Brave, Arc, or Edge into Ditto's isolated browser profile. Everything stays on this Mac."
          )
        )}
        bodyClass="min-w-0 max-w-full space-y-4 p-4"
        data-testid="desktop-browser-import"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck
              class="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>
              <T>
                Local-only on this computer. Source profiles are copied
                read-only and never modified.
              </T>
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading() || importing() || clearing()}
            onClick={() => void refresh()}
            data-testid="browser-import-rescan"
          >
            <RefreshCw
              class={`mr-1.5 h-3.5 w-3.5 ${loading() ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <T>Rescan profiles</T>
          </Button>
        </div>

        <Show when={errorMessage()}>
          {(err) => (
            <div
              role="alert"
              class="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-sm text-foreground"
              data-testid="browser-import-error"
            >
              <AlertTriangle
                class="mt-0.5 h-4 w-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <span>{err()}</span>
            </div>
          )}
        </Show>

        <Show
          when={profiles().length > 0}
          fallback={
            <div
              class="rounded-lg border border-border/70 bg-muted/20 p-4 text-sm text-muted-foreground"
              data-testid="browser-import-empty"
            >
              <Show
                when={!loading()}
                fallback={
                  <div class="flex items-center gap-2">
                    <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                    <T>Scanning installed browser profiles…</T>
                  </div>
                }
              >
                <Show
                  when={discovery() !== null}
                  fallback={
                    <p class="font-medium text-foreground">
                      <T>
                        Browser profile scan failed. Use Rescan profiles to try
                        again.
                      </T>
                    </p>
                  }
                >
                  <p class="font-medium text-foreground">
                    <T>
                      No Safari, Chrome, Brave, Arc, or Edge profiles found on
                      this Mac.
                    </T>
                  </p>
                  <Show when={discovery()?.safariNote}>
                    {(note) => <p class="mt-1 text-xs">{note()}</p>}
                  </Show>
                </Show>
              </Show>
            </div>
          }
        >
          {/* Step 1: Source browser profile selector */}
          <div class="space-y-2">
            <div class="text-xs font-medium text-muted-foreground">
              <T>1. Choose a browser profile</T>
            </div>
            <div
              class="grid gap-2 sm:grid-cols-2"
              role="radiogroup"
              aria-label={t(msg("Source browser profile"))}
              data-testid="browser-import-profile-list"
            >
              <For each={profiles()}>
                {(profile) => {
                  const isSelected = () => selectedProfileId() === profile.id
                  return (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={isSelected() ? "true" : "false"}
                      disabled={importing() || clearing()}
                      onClick={() => selectProfile(profile)}
                      data-testid={`browser-import-profile-${profile.id}`}
                      class={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
                        isSelected()
                          ? "border-primary bg-primary/5"
                          : "border-border/70 bg-background hover:bg-muted/40"
                      }`}
                    >
                      <Show
                        when={profile.avatarDataUrl}
                        fallback={
                          <span
                            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground"
                            aria-hidden="true"
                          >
                            {profileInitials(profile)}
                          </span>
                        }
                      >
                        {(src) => (
                          <img
                            src={src()}
                            alt=""
                            class="h-9 w-9 shrink-0 rounded-full object-cover"
                          />
                        )}
                      </Show>
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center justify-between gap-2">
                          <span class="truncate text-sm font-medium text-foreground">
                            {profile.displayName}
                          </span>
                          <Show when={isSelected()}>
                            <Check
                              class="h-4 w-4 shrink-0 text-primary"
                              aria-hidden="true"
                            />
                          </Show>
                        </div>
                        <div class="truncate text-xs text-muted-foreground">
                          {profile.requiresBrowserDataAccess
                            ? t(msg("Permission needed"))
                            : `${profile.browserName} · ${
                                profile.requiresFullDiskAccess
                                  ? t(msg("Full Disk Access required"))
                                  : profile.browserId === "safari"
                                    ? t(msg("Bookmarks & history"))
                                    : profile.email || profile.profileDirName
                              }`}
                        </div>
                      </div>
                    </button>
                  )
                }}
              </For>
            </div>
          </div>

          {/* Step 2: Explicit per-category consent */}
          <Show when={selectedRequiresBrowserAccess() && selectedProfile()}>
            {(profile) => (
              <div
                ref={(el) => {
                  accessGuidance = el
                }}
                class="space-y-3 rounded-lg border border-border/70 bg-muted/15 p-4 text-sm"
                role="status"
                data-testid="browser-import-access-guidance"
              >
                <div class="flex items-center gap-2 font-semibold text-foreground">
                  <Lock
                    class="h-4 w-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span>
                    {t(msg("Allow Ditto to read {{browser}}"), {
                      browser: profile().browserName,
                    })}
                  </span>
                </div>
                <p class="text-muted-foreground">
                  {t(
                    msg(
                      "macOS protects {{browser}} data and needs your permission before Ditto can import it. Your data stays on this Mac."
                    ),
                    { browser: profile().browserName }
                  )}
                </p>
                <ol class="list-decimal space-y-1.5 pl-5 text-foreground">
                  <li>
                    <T>
                      Open System Settings › Privacy &amp; Security › Files
                      &amp; Folders.
                    </T>
                  </li>
                  <li>
                    {t(msg("Find Ditto in the list and turn on {{browser}}."), {
                      browser: profile().browserName,
                    })}
                  </li>
                  <li>
                    <T>Come back here to continue your import.</T>
                  </li>
                </ol>
                <Show when={accessRechecked() && !loading()}>
                  <p
                    class="text-foreground"
                    data-testid="browser-import-access-still-blocked"
                  >
                    {t(
                      msg(
                        "Ditto still can't read {{browser}}. If the switch is already on, quit and reopen Ditto, then check again."
                      ),
                      { browser: profile().browserName }
                    )}
                  </p>
                </Show>
                <div class="flex flex-wrap items-center gap-2">
                  <Show when={Boolean(api()?.openFilesAndFoldersSettings)}>
                    <Button
                      type="button"
                      size="sm"
                      disabled={openingFda()}
                      onClick={() => void openFilesAndFoldersSettings()}
                      data-testid="browser-import-open-files-folders"
                    >
                      <ExternalLink
                        class="mr-1.5 h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                      <T>Open System Settings</T>
                    </Button>
                  </Show>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loading()}
                    onClick={() => void recheckAccess()}
                    data-testid="browser-import-access-recheck"
                  >
                    <RefreshCw
                      class={`mr-1.5 h-3.5 w-3.5 ${loading() ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <T>Check again</T>
                  </Button>
                </div>
              </div>
            )}
          </Show>

          <Show when={!selectedRequiresBrowserAccess() && selectedProfile()}>
            {(profile) => (
              <div
                class="space-y-3 rounded-lg border border-border/70 bg-muted/15 p-3.5"
                data-testid="browser-import-consent-panel"
              >
                <div class="text-xs font-medium text-muted-foreground">
                  <T>2. Choose what to import</T>
                </div>
                {/* macOS Full Disk Access guidance for Safari */}
                <Show when={selectedRequiresFullDiskAccess()}>
                  <div
                    class="space-y-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
                    role="status"
                    data-testid="browser-import-fda-guidance"
                  >
                    <div class="flex items-center gap-1.5 font-semibold">
                      <Lock
                        class="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                        aria-hidden="true"
                      />
                      <span>
                        <T>Full Disk Access required for Safari</T>
                      </span>
                    </div>
                    <p class="text-muted-foreground">
                      <T>
                        macOS protects Safari bookmarks and browsing history
                        behind Full Disk Access. Open System Settings › Privacy
                        &amp; Security › Full Disk Access, turn on Ditto, then
                        click Rescan profiles. Everything stays local on this
                        Mac.
                      </T>
                    </p>
                    <div class="flex flex-wrap items-center gap-2">
                      <Show when={Boolean(api()?.openFullDiskAccessSettings)}>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={openingFda() || importing() || clearing()}
                          onClick={() => void openFullDiskAccessSettings()}
                          data-testid="browser-import-open-fda"
                        >
                          <ExternalLink
                            class="mr-1.5 h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <T>Open Full Disk Access Settings</T>
                        </Button>
                      </Show>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={loading() || importing() || clearing()}
                        onClick={() => void refresh()}
                        data-testid="browser-import-fda-rescan"
                      >
                        <RefreshCw
                          class={`mr-1.5 h-3.5 w-3.5 ${loading() ? "animate-spin" : ""}`}
                          aria-hidden="true"
                        />
                        <T>Rescan profiles</T>
                      </Button>
                    </div>
                  </div>
                </Show>

                <Show
                  when={isSafariSelected() && !selectedRequiresFullDiskAccess()}
                >
                  <p
                    class="text-xs text-muted-foreground"
                    data-testid="browser-import-safari-scope-note"
                  >
                    <T>
                      Safari supports importing bookmarks and browsing history
                      locally. Cookies, saved passwords, and extensions aren't
                      available from Safari.
                    </T>
                  </p>
                </Show>

                <div class="grid gap-2">
                  <label class="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/50 bg-background px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      class="mt-1 h-4 w-4 accent-primary"
                      checked={effectiveCategories().cookies}
                      disabled={
                        Boolean(profile().requiresFullDiskAccess) ||
                        !profile().available.cookies ||
                        importing() ||
                        clearing()
                      }
                      onChange={() => toggleCategory("cookies")}
                      data-testid="browser-import-cat-cookies"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 font-medium text-foreground">
                        <Globe
                          class="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <T>Cookies &amp; signed-in sessions</T>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Decrypted locally and loaded into Ditto Browser so you
                          stay signed in to your sites.
                        </T>
                      </p>
                    </div>
                  </label>

                  <label class="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/50 bg-background px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      class="mt-1 h-4 w-4 accent-primary"
                      checked={effectiveCategories().bookmarks}
                      disabled={
                        Boolean(profile().requiresFullDiskAccess) ||
                        !profile().available.bookmarks ||
                        importing() ||
                        clearing()
                      }
                      onChange={() => toggleCategory("bookmarks")}
                      data-testid="browser-import-cat-bookmarks"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 font-medium text-foreground">
                        <Bookmark
                          class="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <T>Bookmarks</T>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Merged into Ditto Browser without creating duplicates
                          when you re-import.
                        </T>
                      </p>
                    </div>
                  </label>

                  <label class="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/50 bg-background px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      class="mt-1 h-4 w-4 accent-primary"
                      checked={effectiveCategories().history}
                      disabled={
                        Boolean(profile().requiresFullDiskAccess) ||
                        !profile().available.history ||
                        importing() ||
                        clearing()
                      }
                      onChange={() => toggleCategory("history")}
                      data-testid="browser-import-cat-history"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 font-medium text-foreground">
                        <Clock
                          class="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <T>Browsing history</T>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Recent pages and omnibox suggestions merged
                          idempotently.
                        </T>
                      </p>
                    </div>
                  </label>

                  <label class="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/50 bg-background px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      class="mt-1 h-4 w-4 accent-primary"
                      checked={effectiveCategories().passwords}
                      disabled={
                        Boolean(profile().requiresFullDiskAccess) ||
                        !profile().available.passwords ||
                        importing() ||
                        clearing()
                      }
                      onChange={() => toggleCategory("passwords")}
                      data-testid="browser-import-cat-passwords"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 font-medium text-foreground">
                        <KeyRound
                          class="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <T>Saved passwords</T>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Decrypted in memory and re-encrypted directly into
                          Ditto's browser profile. Never written as a plaintext
                          CSV file.
                        </T>
                      </p>
                    </div>
                  </label>

                  <label class="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/50 bg-background px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      class="mt-1 h-4 w-4 accent-primary"
                      checked={effectiveCategories().extensions}
                      disabled={
                        Boolean(profile().requiresFullDiskAccess) ||
                        !profile().available.extensions ||
                        importing() ||
                        clearing()
                      }
                      onChange={() => toggleCategory("extensions")}
                      data-testid="browser-import-cat-extensions"
                    />
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5 font-medium text-foreground">
                        <Layers
                          class="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <T>Extensions list</T>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Lists your Chrome Web Store extensions with one-click
                          install pages inside Ditto Browser.
                        </T>
                      </p>
                    </div>
                  </label>
                </div>

                {/* Pre-prompt OS credential explainer */}
                <Show when={needsKeychainPrompt()}>
                  <div
                    class="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs text-foreground"
                    data-testid="browser-import-keychain-explainer"
                  >
                    <div class="flex items-center gap-1.5 font-semibold">
                      <Lock
                        class="h-3.5 w-3.5 text-primary"
                        aria-hidden="true"
                      />
                      <span>
                        {discovery()?.platform === "win32"
                          ? t(msg("Windows DPAPI decryption: {{browser}}"), {
                              browser: profile().browserName,
                            })
                          : t(msg("macOS Keychain prompt: {{service}}"), {
                              service: profile().keychainService,
                            })}
                      </span>
                    </div>
                    <p class="mt-1 text-muted-foreground">
                      {discovery()?.platform === "win32"
                        ? t(
                            msg(
                              "Ditto decrypts {{browser}} cookies and saved passwords locally using your Windows user profile (DPAPI). Close {{browser}} first if it locks profile files. Decrypted data stays strictly on this computer and is never sent to Ditto servers."
                            ),
                            { browser: profile().browserName }
                          )
                        : t(
                            msg(
                              'When you start the import, macOS will ask to allow Ditto to read "{{service}}" in your Keychain. Choose Allow for a one-time import (or Always Allow if you plan to re-import later). Decrypted cookies and passwords stay strictly on this Mac and are never sent to Ditto servers.'
                            ),
                            { service: profile().keychainService }
                          )}
                    </p>
                  </div>
                </Show>

                <Show when={discovery()?.syncDisclosure}>
                  {(disclosure) => (
                    <p class="text-[11px] text-muted-foreground">
                      {disclosure()}
                    </p>
                  )}
                </Show>

                {/* Explicit consent checkbox */}
                <label class="flex cursor-pointer items-start gap-2.5 pt-1 text-xs text-foreground">
                  <input
                    type="checkbox"
                    class="mt-0.5 h-4 w-4 accent-primary"
                    checked={consentChecked()}
                    disabled={
                      Boolean(profile().requiresFullDiskAccess) ||
                      importing() ||
                      clearing()
                    }
                    onChange={(e) => setConsentChecked(e.currentTarget.checked)}
                    data-testid="browser-import-consent-checkbox"
                  />
                  <span>
                    {t(
                      msg(
                        "I consent to copying the selected categories from {{browser}} ({{profile}}) into Ditto's local browser profile on this computer."
                      ),
                      {
                        browser: profile().browserName,
                        profile: profile().displayName,
                      }
                    )}
                  </span>
                </label>

                {/* Progress bar during import */}
                <Show when={importing() && progress()}>
                  {(prog) => (
                    <div
                      class="space-y-1.5 rounded-md border border-border/60 bg-background p-3"
                      role="status"
                      aria-live="polite"
                      data-testid="browser-import-progress"
                    >
                      <div class="flex items-center justify-between text-xs">
                        <span class="flex items-center gap-1.5 font-medium text-foreground">
                          <Loader2
                            class="h-3.5 w-3.5 animate-spin text-primary"
                            aria-hidden="true"
                          />
                          {prog().detail}
                        </span>
                        <span class="tabular-nums text-muted-foreground">
                          {prog().percent}%
                        </span>
                      </div>
                      <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          class="h-full bg-primary transition-all duration-200"
                          style={{ width: `${prog().percent}%` }}
                        />
                      </div>
                    </div>
                  )}
                </Show>

                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      selectedRequiresFullDiskAccess() ||
                      importing() ||
                      clearing() ||
                      !consentChecked() ||
                      selectedCategoryCount() === 0
                    }
                    onClick={() => void runImport()}
                    data-testid="browser-import-start"
                  >
                    <Download class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    <Show
                      when={importStatus()?.hasImportedData}
                      fallback={<T>Import into Ditto Browser</T>}
                    >
                      <T>Re-import (merge without duplicates)</T>
                    </Show>
                  </Button>

                  <Show when={!props.embedded}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={launchingBrowser() || importing() || clearing()}
                      onClick={() => void openDittoBrowser()}
                      data-testid="browser-import-open-browser"
                    >
                      <ExternalLink
                        class="mr-1.5 h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                      <T>Open Ditto Browser</T>
                    </Button>
                  </Show>
                </div>
              </div>
            )}
          </Show>
        </Show>

        {/* Step 3: Result summary + one-click extension reinstall + undo */}
        <Show when={summaryCounts() || importStatus()?.hasImportedData}>
          <div
            class="space-y-3 rounded-lg border border-border/70 bg-background p-3.5"
            data-testid="browser-import-summary"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <CheckCircle2 class="h-4 w-4 text-primary" aria-hidden="true" />
                <span class="text-sm font-medium text-foreground">
                  <T>Imported into Ditto Browser</T>
                </span>
              </div>
              <Show when={importStatus()?.hasImportedData}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={clearing() || importing()}
                  onClick={confirmClear}
                  data-testid="browser-import-clear"
                >
                  <Trash2 class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  <Show when={!clearing()} fallback={<T>Clearing…</T>}>
                    <T>Clear imported data</T>
                  </Show>
                </Button>
              </Show>
            </div>

            <Show when={summaryCounts()}>
              {(counts) => (
                <dl
                  class="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3"
                  data-testid="browser-import-counts"
                >
                  <div class="rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
                    <dt class="text-muted-foreground">
                      <T>Cookies</T>
                    </dt>
                    <dd class="mt-0.5 font-medium text-foreground">
                      {t(msg("{{count}} imported"), {
                        count: counts().cookies.imported,
                      })}
                      <Show when={counts().cookies.skippedProtected > 0}>
                        <span class="block text-[11px] font-normal text-muted-foreground">
                          {t(msg("{{count}} protected skipped"), {
                            count: counts().cookies.skippedProtected,
                          })}
                        </span>
                      </Show>
                    </dd>
                  </div>
                  <div class="rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
                    <dt class="text-muted-foreground">
                      <T>Bookmarks</T>
                    </dt>
                    <dd class="mt-0.5 font-medium text-foreground">
                      {t(msg("{{count}} imported"), {
                        count: counts().bookmarks.imported,
                      })}
                      <Show when={counts().bookmarks.skippedDuplicates > 0}>
                        <span class="block text-[11px] font-normal text-muted-foreground">
                          {t(msg("{{count}} already present"), {
                            count: counts().bookmarks.skippedDuplicates,
                          })}
                        </span>
                      </Show>
                    </dd>
                  </div>
                  <div class="rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
                    <dt class="text-muted-foreground">
                      <T>History</T>
                    </dt>
                    <dd class="mt-0.5 font-medium text-foreground">
                      {t(msg("{{count}} pages"), {
                        count: counts().history.imported,
                      })}
                      <Show when={counts().history.skippedDuplicates > 0}>
                        <span class="block text-[11px] font-normal text-muted-foreground">
                          {t(msg("{{count}} already present"), {
                            count: counts().history.skippedDuplicates,
                          })}
                        </span>
                      </Show>
                    </dd>
                  </div>
                  <div class="rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
                    <dt class="text-muted-foreground">
                      <T>Passwords</T>
                    </dt>
                    <dd class="mt-0.5 font-medium text-foreground">
                      {t(msg("{{count}} imported"), {
                        count: counts().passwords.imported,
                      })}
                      <Show when={counts().passwords.skippedDuplicates > 0}>
                        <span class="block text-[11px] font-normal text-muted-foreground">
                          {t(msg("{{count}} already present"), {
                            count: counts().passwords.skippedDuplicates,
                          })}
                        </span>
                      </Show>
                    </dd>
                  </div>
                  <div class="rounded-md border border-border/50 bg-muted/20 px-2.5 py-2">
                    <dt class="text-muted-foreground">
                      <T>Extensions</T>
                    </dt>
                    <dd class="mt-0.5 font-medium text-foreground">
                      {t(msg("{{count}} found"), {
                        count: counts().extensions.found,
                      })}
                    </dd>
                  </div>
                </dl>
              )}
            </Show>

            <Show when={extensionsToShow().length > 0}>
              <div
                class="space-y-2 border-t border-border/60 pt-3"
                data-testid="browser-import-extensions"
              >
                <div class="text-xs font-medium text-foreground">
                  <T>Reinstall your Chrome Web Store extensions</T>
                </div>
                <p class="text-[11px] text-muted-foreground">
                  <T>
                    Chrome 137+ requires installing extensions from the Chrome
                    Web Store. Click Install to open each extension directly in
                    Ditto Browser.
                  </T>
                </p>
                <div class="divide-y divide-border/50 rounded-md border border-border/60">
                  <For each={extensionsToShow()}>
                    {(ext) => (
                      <SettingsRow
                        title={ext.name}
                        description={
                          ext.description ||
                          (ext.version ? `v${ext.version}` : ext.id)
                        }
                        action={
                          <Show
                            when={!ext.alreadyInstalled}
                            fallback={
                              <span class="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                                <Check class="h-3 w-3" aria-hidden="true" />
                                <T>Installed</T>
                              </span>
                            }
                          >
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={openingExtId() === ext.id}
                              onClick={() => void openExtensionStore(ext.id)}
                              data-testid={`browser-import-install-ext-${ext.id}`}
                            >
                              <ExternalLink
                                class="mr-1.5 h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              <T>Install</T>
                            </Button>
                          </Show>
                        }
                      />
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </Show>

        <Show when={discovery()?.safariNote && profiles().length > 0}>
          {(note) => <p class="text-[11px] text-muted-foreground">{note()}</p>}
        </Show>
      </SettingsGroup>
    </Show>
  )
}
