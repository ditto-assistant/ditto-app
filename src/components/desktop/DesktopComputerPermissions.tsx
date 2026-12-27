import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import SettingsDrawer from "@/components/shell/SettingsDrawer"
import {
  SettingsActionRow,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import type {
  DesktopComputerPermissionPane,
  DesktopComputerPermissionsStatus,
} from "@/types/desktop"

const LIVE_POLL_INTERVAL_MS = 2500

export interface DesktopComputerPermissionsProps {
  /**
   * Presentation style:
   * - `"row"` (default): one Settings row with the overall state, which opens
   *   the details in a drawer.
   * - `"compact"`: borderless card body for embedding inside the Settings
   *   desktop cockpit or devices drawer without nested chrome.
   */
  variant?: "row" | "compact"
  /**
   * Skip the internal `local_computers` feature-flag gate when a parent
   * container already gates visibility (default: `false`).
   */
  ignoreFeatureFlag?: boolean
  /**
   * Called whenever the helper's permission snapshot updates (e.g. so an
   * enrollment wizard or cockpit badge can react live as grants change).
   */
  onPermissionsChange?: (status: DesktopComputerPermissionsStatus) => void
}

/**
 * macOS Screen Recording and Accessibility onboarding for the signed
 * `Ditto Computer Use.app` helper (DITTO-3255).
 *
 * Self-contained so both Settings → Ditto Code today and the upcoming Desktop
 * cockpit / devices drawer can host it directly. Gated behind the
 * `local_computers` feature flag (default OFF). Never activates remote control;
 * only inspects helper permissions, deep-links to macOS System Settings, and
 * restarts the helper when needed.
 */
export default function DesktopComputerPermissions(
  props: DesktopComputerPermissionsProps
) {
  const t = useT()
  const api = window.dittoDesktop?.computerPermissions
  const flag = useFeature(FLAG_LOCAL_COMPUTERS)
  const [status, setStatus] = createSignal<DesktopComputerPermissionsStatus>()
  const [busy, setBusy] = createSignal<string | null>(null)
  const [actionProblem, setActionProblem] = createSignal<string>()
  const [open, setOpen] = createSignal(false)

  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const visible = () =>
    Boolean(api) && (props.ignoreFeatureFlag === true || flag())

  const applyStatus = (next: DesktopComputerPermissionsStatus) => {
    if (disposed) return
    setStatus(next)
    props.onPermissionsChange?.(next)
  }

  let checkInFlight = false
  let queuedManualCheck = false
  const runCheck = async (silent = false) => {
    if (!api || disposed) return
    if (checkInFlight) {
      if (!silent) {
        queuedManualCheck = true
        setBusy("check")
        setActionProblem(undefined)
      }
      return
    }
    checkInFlight = true
    if (!silent) {
      setBusy("check")
      setActionProblem(undefined)
    }
    try {
      const result = await api.check()
      if (disposed) return
      if (result?.ok) {
        setActionProblem(undefined)
        applyStatus(result.value)
      } else {
        setActionProblem(
          result?.message ||
            t(msg("Couldn't check macOS permissions. Try again."))
        )
      }
    } catch {
      if (disposed) return
      setActionProblem(t(msg("Couldn't check macOS permissions. Try again.")))
    } finally {
      checkInFlight = false
      if (disposed) {
        queuedManualCheck = false
      } else if (queuedManualCheck) {
        queuedManualCheck = false
        void runCheck(false)
      } else if (!silent) {
        setBusy(null)
      }
    }
  }

  const openPane = async (pane: DesktopComputerPermissionPane) => {
    if (!api || busy() || disposed) return
    setBusy(pane)
    setActionProblem(undefined)
    try {
      const result = await api.openSystemSettings(pane)
      if (disposed) return
      if (result?.ok) {
        applyStatus(result.value)
      } else {
        setActionProblem(
          result?.message ||
            t(msg("Couldn't open macOS System Settings. Open it manually."))
        )
      }
    } catch {
      if (disposed) return
      setActionProblem(
        t(msg("Couldn't open macOS System Settings. Open it manually."))
      )
    } finally {
      if (!disposed) setBusy(null)
    }
  }

  const restartHelper = async () => {
    if (!api || busy() || disposed) return
    setBusy("restart")
    setActionProblem(undefined)
    try {
      const result = await api.restartHelper()
      if (disposed) return
      if (result?.ok) {
        applyStatus(result.value)
      } else {
        setActionProblem(
          result?.message ||
            t(msg("Couldn't restart Ditto Computer Use. Try again."))
        )
      }
    } catch {
      if (disposed) return
      setActionProblem(
        t(msg("Couldn't restart Ditto Computer Use. Try again."))
      )
    } finally {
      if (!disposed) setBusy(null)
    }
  }

  const revealHelper = async () => {
    if (!api || busy() || disposed) return
    setBusy("reveal")
    setActionProblem(undefined)
    try {
      const result = await api.revealHelper()
      if (disposed) return
      if (!result?.ok) {
        setActionProblem(
          result?.message ||
            t(msg("Couldn't reveal Ditto Computer Use in Finder."))
        )
      }
    } catch {
      if (disposed) return
      setActionProblem(t(msg("Couldn't reveal Ditto Computer Use in Finder.")))
    } finally {
      if (!disposed) setBusy(null)
    }
  }

  createEffect(
    () => api,
    (bridge) => {
      if (!bridge) return
      return bridge.onStatus((next) => applyStatus(next))
    }
  )

  // Check permissions once when the section becomes visible, and re-check live
  // when returning from macOS System Settings or while either grant is missing.
  createEffect(visible, (isVisible) => {
    if (!isVisible || !api) return
    let active = true
    void Promise.resolve()
      .then(() => api.setAvailable?.(true))
      .catch(() => {})
      .then(() => {
        if (active) void runCheck(false)
      })
    const onFocus = () => {
      if (document.visibilityState === "visible") {
        void runCheck(true)
      }
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onFocus)
    return () => {
      active = false
      void Promise.resolve()
        .then(() => api.setAvailable?.(false))
        .catch(() => {})
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onFocus)
    }
  })

  createEffect(
    () => {
      const current = status()
      return (
        visible() &&
        Boolean(current?.supported) &&
        current?.checked === true &&
        (!current.accessibility || !current.screenRecording)
      )
    },
    (needsPoll) => {
      if (!needsPoll) return
      const timer = setInterval(() => {
        if (document.visibilityState === "visible") {
          void runCheck(true)
        }
      }, LIVE_POLL_INTERVAL_MS)
      return () => clearInterval(timer)
    }
  )

  const stateLabel = (granted: boolean): string => {
    const current = status()
    if (!current || !current.checked) {
      return busy() === "check" ? t(msg("Checking…")) : t(msg("Not checked"))
    }
    return granted ? t(msg("Allowed")) : t(msg("Not allowed"))
  }

  const stateTone = (granted: boolean): string => {
    const current = status()
    if (!current || !current.checked) return "text-muted-foreground"
    return granted
      ? "text-emerald-500 font-medium"
      : "text-amber-500 font-medium"
  }

  const allGranted = () => {
    const current = status()
    return Boolean(
      current?.checked && current.accessibility && current.screenRecording
    )
  }

  const summary = (): string => {
    const current = status()
    if (current?.supported === false)
      return t(msg("Not needed on this computer"))
    if (!current?.checked)
      return busy() === "check"
        ? t(msg("Checking…"))
        : t(msg("Couldn't check. Open to try again."))
    if (allGranted())
      return t(msg("Accessibility and Screen Recording allowed"))
    if (!current.accessibility && !current.screenRecording)
      return t(msg("Accessibility and Screen Recording are not allowed yet"))
    return current.accessibility
      ? t(msg("Screen Recording is not allowed yet"))
      : t(msg("Accessibility is not allowed yet"))
  }

  const body = (): JSX.Element => (
    <div class="space-y-4" data-testid="desktop-computer-permissions">
      <Show
        when={status()?.supported === true}
        fallback={
          <Show
            when={status()?.supported === false}
            fallback={
              <div
                class="space-y-2"
                data-testid="desktop-computer-permissions-loading"
              >
                <p class="text-sm text-muted-foreground">
                  {busy() === "check"
                    ? t(msg("Checking macOS Computer Use permissions…"))
                    : t(
                        msg("macOS Computer Use permission status unavailable.")
                      )}
                </p>
                <Show when={actionProblem()}>
                  <p
                    role="alert"
                    class="text-sm text-destructive"
                    data-testid="desktop-computer-permissions-action-error"
                  >
                    {actionProblem()}
                  </p>
                </Show>
                <Show when={busy() !== "check"}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={Boolean(busy())}
                    data-testid="recheck-computer-permissions"
                    onClick={() => void runCheck(false)}
                  >
                    <T>Check again</T>
                  </Button>
                </Show>
              </div>
            }
          >
            <p
              class="text-sm text-muted-foreground"
              data-testid="desktop-computer-permissions-unsupported"
            >
              <T>
                Native Computer Use permissions apply to macOS only. This device
                does not require Screen Recording or Accessibility setup.
              </T>
            </p>
          </Show>
        }
      >
        <div class="space-y-3">
          <SettingsRow
            title={t(msg("Accessibility"))}
            description={t(
              msg(
                "Lets Ditto read controls, click and type when you ask it to."
              )
            )}
            action={
              <div class="flex items-center gap-2">
                <span
                  class={`text-xs ${stateTone(status()?.accessibility === true)}`}
                  data-testid="permission-state-accessibility"
                >
                  {stateLabel(status()?.accessibility === true)}
                </span>
                <Button
                  size="sm"
                  variant={status()?.accessibility ? "ghost" : "outline"}
                  disabled={Boolean(busy())}
                  aria-label={t(msg("Open Accessibility settings"))}
                  data-testid="open-settings-accessibility"
                  onClick={() => void openPane("accessibility")}
                >
                  <T>Open Settings</T>
                </Button>
              </div>
            }
          />

          <SettingsRow
            title={t(msg("Screen Recording"))}
            description={t(
              msg("Lets Ditto take screenshots of the apps you ask it to use.")
            )}
            action={
              <div class="flex items-center gap-2">
                <span
                  class={`text-xs ${stateTone(status()?.screenRecording === true)}`}
                  data-testid="permission-state-screen-recording"
                >
                  {stateLabel(status()?.screenRecording === true)}
                </span>
                <Button
                  size="sm"
                  variant={status()?.screenRecording ? "ghost" : "outline"}
                  disabled={Boolean(busy())}
                  aria-label={t(msg("Open Screen Recording settings"))}
                  data-testid="open-settings-screen-recording"
                  onClick={() => void openPane("screenRecording")}
                >
                  <T>Open Settings</T>
                </Button>
              </div>
            }
          />
        </div>

        <p
          class="text-sm text-muted-foreground"
          role="status"
          aria-live="polite"
          data-testid="desktop-computer-permissions-summary"
        >
          <Show
            when={allGranted()}
            fallback={
              <>
                <T>
                  Turn on Ditto Computer Use in both lists. If you also see
                  Ditto, leave that row unchanged. If Ditto Computer Use is
                  missing, drag it from the floating panel into the list.
                </T>
                <Show when={!status()?.screenRecording}>
                  {" "}
                  <T>
                    After allowing Screen Recording, restart the helper below.
                    Ditto stays open.
                  </T>
                </Show>
              </>
            }
          >
            <T>
              Both permissions are allowed for Ditto Computer Use on this Mac.
            </T>
          </Show>
        </p>

        <div class="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={Boolean(busy())}
            data-testid="recheck-computer-permissions"
            onClick={() => void runCheck(false)}
          >
            {busy() === "check" ? t(msg("Checking…")) : t(msg("Check again"))}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={Boolean(busy())}
            data-testid="restart-computer-helper"
            onClick={() => void restartHelper()}
          >
            {busy() === "restart"
              ? t(msg("Restarting helper…"))
              : t(msg("Restart helper"))}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={Boolean(busy())}
            data-testid="reveal-computer-helper"
            onClick={() => void revealHelper()}
          >
            <T>Reveal helper in Finder</T>
          </Button>
        </div>

        <details class="space-y-1 text-xs text-muted-foreground">
          <summary class="cursor-pointer">
            <T>About macOS permissions</T>
          </summary>
          <p data-testid="macos-reprompt-note">
            <T>
              macOS 15+ periodically re-confirms Screen Recording access (about
              once a month). If a permission is turned off or lapses, Ditto
              reports it here and on your phone instead of failing silently.
            </T>
          </p>
          <p>
            <T>
              Permissions can only be granted locally on this Mac. Remote
              enablement is disabled by design. Because Ditto Computer Use is
              signed with Ditto&apos;s Developer ID, grants stay intact across
              updates.
            </T>
          </p>
        </details>

        <Show when={actionProblem()}>
          <p
            role="alert"
            class="text-sm text-destructive"
            data-testid="desktop-computer-permissions-action-error"
          >
            {actionProblem()}
          </p>
        </Show>

        <Show when={status()?.error && status()?.error !== actionProblem()}>
          <p
            role="alert"
            class="text-sm text-destructive"
            data-testid="desktop-computer-permissions-error"
          >
            {status()?.error}
          </p>
        </Show>
      </Show>
    </div>
  )

  return (
    <Show when={visible()}>
      <Show
        when={props.variant === "compact"}
        fallback={
          <>
            <SettingsActionRow
              title={t(msg("macOS permissions"))}
              description={actionProblem() || summary()}
              ariaLabel={t(msg("macOS permissions"))}
              ariaHaspopup="dialog"
              openTestId="desktop-computer-permissions-open"
              trailing="chevron"
              onActivate={() => setOpen(true)}
            />
            <SettingsDrawer
              open={open()}
              onOpenChange={setOpen}
              title={t(msg("macOS permissions"))}
              description={t(
                msg(
                  "Ditto needs Screen Recording and Accessibility on this Mac to see and use your apps when you ask it to."
                )
              )}
            >
              {body()}
            </SettingsDrawer>
          </>
        }
      >
        {body()}
      </Show>
    </Show>
  )
}
