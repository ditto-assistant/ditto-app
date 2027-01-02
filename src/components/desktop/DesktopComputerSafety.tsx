import { removesListItem } from "@/lib/doubleClick"
import { OctagonX, Play, Plus, Trash2 } from "lucide-solid"
import { createSignal, For, onSettled, Show } from "solid-js"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import SettingsDrawer from "@/components/shell/SettingsDrawer"
import {
  SettingsActionRow,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { computerLiveBridge } from "@/desktop/desktopComputerLive"
import {
  computerLiveAvailable,
  desktopComputerEnabled,
} from "@/desktop/liveLauncherState"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import type {
  DesktopComputerLocalLogEntry,
  DesktopComputerLocalPolicyStatus,
} from "@/types/desktop"

/**
 * Desktop-only Mac-local safety rows (DITTO-3258). STOP stays on the page; the
 * denied apps and the log open in a drawer:
 * - Kill Switch Layer 5: STOP button (mirrors menu-bar item & ⌘⇧⎋ hotkey) that
 *   persists locally on disk and cannot be overridden by the server.
 * - Mac-local denied apps list (built-in protected apps + user-added apps).
 * - Local append-only sanitized action log preview.
 */
export default function DesktopComputerSafety() {
  const t = useT()
  const localComputersEnabled = useFeature(FLAG_LOCAL_COMPUTERS)
  const api = () =>
    typeof window !== "undefined"
      ? window.dittoDesktop?.computerLocalPolicy
      : undefined

  const [status, setStatus] = createSignal<DesktopComputerLocalPolicyStatus>()
  const [logEntries, setLogEntries] = createSignal<
    DesktopComputerLocalLogEntry[]
  >([])
  const [appDraft, setAppDraft] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  let statusSeq = 0
  let logSeq = 0

  const applyStatus = (next: DesktopComputerLocalPolicyStatus) => {
    statusSeq += 1
    setStatus(next)
  }

  const refreshLog = async () => {
    const policyApi = api()
    if (!policyApi) return
    const seq = ++logSeq
    const logRes = await policyApi.readLog(20).catch(() => undefined)
    if (logRes?.ok && seq === logSeq) setLogEntries(logRes.value)
  }

  const refresh = async () => {
    const policyApi = api()
    if (!policyApi) return
    const statusAtStart = statusSeq
    const logAtStart = ++logSeq
    const [statusRes, logRes] = await Promise.all([
      policyApi.status().catch(() => undefined),
      policyApi.readLog(20).catch(() => undefined),
    ])
    if (statusRes?.ok && statusAtStart === statusSeq) setStatus(statusRes.value)
    if (logRes?.ok && logAtStart === logSeq) setLogEntries(logRes.value)
  }

  onSettled(() => {
    const policyApi = api()
    if (!policyApi) return
    void refresh()
    const dispose = policyApi.onStatus((next) => {
      applyStatus(next)
      void refreshLog()
    })
    return () => dispose()
  })

  const handleStop = async () => {
    const policyApi = api()
    if (!policyApi || busy()) return
    setBusy(true)
    try {
      const res = await policyApi.stop("settings_stop")
      if (res.ok) {
        applyStatus(res.value)
        toast.success(t(msg("Local computer control stopped on this Mac.")))
      } else {
        toast.error(
          res.message ||
            t(msg("Could not stop local computer control on this Mac."))
        )
      }
    } catch {
      toast.error(t(msg("Could not stop local computer control on this Mac.")))
    } finally {
      setBusy(false)
    }
  }

  const handleResume = async () => {
    const policyApi = api()
    if (!policyApi || busy()) return
    setBusy(true)
    try {
      const res = await policyApi.resume()
      if (res.ok) {
        applyStatus(res.value)
        toast.success(t(msg("Local computer control resumed on this Mac.")))
      } else {
        toast.error(
          res.message ||
            t(msg("Could not resume local computer control on this Mac."))
        )
      }
    } catch {
      toast.error(
        t(msg("Could not resume local computer control on this Mac."))
      )
    } finally {
      setBusy(false)
    }
  }

  const handleAddDeniedApp = async (event: Event) => {
    event.preventDefault()
    const policyApi = api()
    const next = appDraft().trim()
    if (!policyApi || !next || busy()) return
    setBusy(true)
    try {
      const res = await policyApi.addDeniedApp(next)
      if (res.ok) {
        applyStatus(res.value)
        setAppDraft("")
        toast.success(
          t(msg("Added {{app}} to Mac-local denied apps."), { app: next })
        )
      } else {
        toast.error(res.message || t(msg("Could not add app to denied list.")))
      }
    } catch {
      toast.error(t(msg("Could not add app to denied list.")))
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveDeniedApp = async (appName: string) => {
    const policyApi = api()
    if (!policyApi || busy()) return
    setBusy(true)
    try {
      const res = await policyApi.removeDeniedApp(appName)
      if (res.ok) {
        applyStatus(res.value)
      } else {
        toast.error(
          res.message || t(msg("Could not remove app from denied list."))
        )
      }
    } catch {
      toast.error(t(msg("Could not remove app from denied list.")))
    } finally {
      setBusy(false)
    }
  }

  const blockedSummary = () => {
    const current = status()
    if (!current) return t(msg("Apps Ditto may never use on this Mac"))
    const added = current.deniedApps.length
    const always = t(msg("{{count}} apps always protected"), {
      count: current.builtinDeniedApps.length,
    })
    return added > 0
      ? `${t(msg("{{count}} blocked by you"), { count: added })} · ${always}`
      : always
  }

  return (
    <Show
      when={localComputersEnabled() && api() && status()?.supported !== false}
    >
      <>
        <Show
          when={
            computerLiveAvailable() &&
            status() &&
            !status()?.localStopped &&
            !desktopComputerEnabled()
          }
        >
          <SettingsRow
            title={t(msg("Computer Use"))}
            description={t(
              msg(
                "Allow Ditto to control this Mac. To see its screen from another device, open Chat details → Computers and choose View live."
              )
            )}
            action={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    const result = await computerLiveBridge()?.openSetup()
                    if (result?.ok) return
                  } catch {
                    // Keep the local permission prompt under the user's control.
                  }
                  toast.error(t(msg("Couldn't open Computer Use setup.")))
                }}
              >
                <T>Set up</T>
              </Button>
            }
          />
        </Show>
        <SettingsRow
          title={
            status()?.localStopped
              ? t(msg("Stopped on this Mac"))
              : t(msg("Emergency stop"))
          }
          description={
            status()?.localStopped
              ? t(
                  msg(
                    "All local computer sessions and relays are blocked on this Mac. The server cannot override this."
                  )
                )
              : t(
                  msg(
                    "Ends everything Ditto is doing on this Mac. Also in the menu bar and on ⌘⇧⎋."
                  )
                )
          }
          action={
            <Show
              when={status()?.localStopped}
              fallback={
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={busy()}
                  onClick={() => void handleStop()}
                  data-testid="desktop-local-stop-button"
                >
                  <OctagonX class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  <T>STOP</T>
                </Button>
              }
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy()}
                onClick={() => void handleResume()}
                data-testid="desktop-local-resume-button"
              >
                <Play class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                <T>Resume on this Mac</T>
              </Button>
            </Show>
          }
        />

        <SettingsActionRow
          title={t(msg("Blocked apps and activity"))}
          description={blockedSummary()}
          ariaLabel={t(msg("Blocked apps and activity"))}
          ariaHaspopup="dialog"
          openTestId="desktop-computer-safety-open"
          trailing="chevron"
          onActivate={() => setOpen(true)}
        />
        <SettingsDrawer
          open={open()}
          onOpenChange={setOpen}
          title={t(msg("Blocked apps and activity"))}
          description={t(
            msg(
              "Ditto can't use blocked apps. The list stays on this Mac, and the server can't override it."
            )
          )}
        >
          <div class="grid gap-6">
            <form class="flex items-center gap-2" onSubmit={handleAddDeniedApp}>
              <Input
                value={appDraft()}
                onInput={(e) => setAppDraft(e.currentTarget.value)}
                aria-label={t(msg("App name or bundle ID to block"))}
                placeholder={t(
                  msg("App name or bundle ID (e.g. Signal or com.apple.Notes)")
                )}
                disabled={busy()}
                data-testid="desktop-denied-app-input"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={busy() || !appDraft().trim()}
                data-testid="desktop-denied-app-add"
              >
                <Plus class="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                <T>Block</T>
              </Button>
            </form>

            <Show when={(status()?.deniedApps.length ?? 0) > 0}>
              <ul class="grid gap-1.5" data-testid="desktop-user-denied-apps">
                <For each={status()?.deniedApps ?? []}>
                  {(appName) => (
                    <li class="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-1.5 text-xs">
                      <span class="truncate font-mono text-foreground">
                        {appName}
                      </span>
                      <button
                        ref={removesListItem}
                        type="button"
                        class="text-muted-foreground hover:text-destructive"
                        disabled={busy()}
                        aria-label={t(msg("Remove {{app}}"), { app: appName })}
                        onClick={() => void handleRemoveDeniedApp(appName)}
                      >
                        <Trash2 class="h-3.5 w-3.5" />
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>

            <Show when={(status()?.builtinDeniedApps.length ?? 0) > 0}>
              <div class="grid gap-2">
                <span class="text-sm font-medium">
                  <T>Always protected on this Mac</T>
                </span>
                <div class="flex flex-wrap gap-1.5">
                  <For each={status()?.builtinDeniedApps ?? []}>
                    {(entry) => (
                      <span class="rounded-md border border-border/60 bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground">
                        {entry.label}
                      </span>
                    )}
                  </For>
                </div>
              </div>
            </Show>

            <Show when={logEntries().length > 0}>
              <div class="grid gap-2">
                <span class="text-sm font-medium">
                  <T>Recent activity on this Mac</T>
                </span>
                <ul class="grid gap-1 text-xs">
                  <For each={logEntries().slice(0, 8)}>
                    {(entry) => (
                      <li class="flex items-center justify-between gap-2 rounded bg-muted/30 px-2 py-1">
                        <span class="truncate font-mono text-foreground">
                          {entry.toolName} · {entry.decision}
                        </span>
                        <span class="shrink-0 text-muted-foreground">
                          {entry.outcome}
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
          </div>
        </SettingsDrawer>
      </>
    </Show>
  )
}
