import { createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { Power, ShieldCheck, Smartphone, Wifi } from "lucide-solid"
import { FLAG_MOBILE_EGRESS_TUNNEL } from "@/api/features"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useFeature } from "@/hooks/useFeatures"
import { browserOpen } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import {
  buildDefaultStatus,
  dailyCapBytesFor,
  formatMegabytes,
  getMobileEgressPlatform,
  getMobileEgressPlugin,
  isMobileEgressEnvOverrideEnabled,
  MOBILE_EGRESS_CAP_PRESETS_MB,
  type MobileEgressMode,
  mobileEgressSettings,
  mobileEgressStatus,
  setMobileEgressStatus,
  updateMobileEgressSettings,
} from "@/lib/mobileEgressTunnel"

/**
 * Opt-in Settings card for routing the user's own Ditto cloud browser through
 * this mobile device (iOS foreground/Live View relay; Android dataSync
 * foreground service). Strictly hidden unless `mobile_egress_tunnel` is ON.
 */
export default function MobileEgressTunnel() {
  const t = useT()
  const flagEnabled = useFeature(FLAG_MOBILE_EGRESS_TUNNEL)
  const [busy, setBusy] = createSignal(false)
  const [showConsent, setShowConsent] = createSignal(false)
  const [errorMsg, setErrorMsg] = createSignal("")

  const platform = createMemo(() => getMobileEgressPlatform())
  const visible = createMemo(
    () =>
      Boolean(platform()) &&
      (flagEnabled() || isMobileEgressEnvOverrideEnabled())
  )

  onSettled(() => {
    const plugin = getMobileEgressPlugin()
    const currentPlatform = platform()
    if (!plugin || !currentPlatform || !visible()) return
    void plugin
      .getStatus()
      .then((st) => {
        if (st) setMobileEgressStatus(st)
      })
      .catch(() => {})
  })

  const settings = () => mobileEgressSettings()
  const status = createMemo(() => {
    const p = platform()
    if (!p) return undefined
    return mobileEgressStatus() ?? buildDefaultStatus(p, settings())
  })

  const totalBytesToday = createMemo(() => {
    const st = status()
    if (!st) return 0
    return Math.max(0, (st.bytesSentToday || 0) + (st.bytesReceivedToday || 0))
  })

  const capBytes = createMemo(() => dailyCapBytesFor(settings()))
  const usagePercent = createMemo(() => {
    const cap = capBytes()
    if (cap <= 0) return 0
    return Math.min(100, Math.round((totalBytesToday() / cap) * 100))
  })

  const isActivelyRunning = createMemo(() => {
    const st = status()
    return (
      settings().enabled &&
      Boolean(st && (st.state === "connected" || st.state === "connecting"))
    )
  })

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    if (busy()) return
    setErrorMsg("")
    if (nextEnabled && !settings().consentAccepted) {
      setShowConsent(true)
      return
    }
    setBusy(true)
    try {
      updateMobileEgressSettings({ enabled: nextEnabled })
      if (!nextEnabled) {
        const plugin = getMobileEgressPlugin()
        const st = await plugin?.stop()
        if (st) setMobileEgressStatus(st)
      }
    } catch {
      setErrorMsg(t(msg("Couldn't update mobile relay setting. Try again.")))
    } finally {
      setBusy(false)
    }
  }

  const handleAcceptConsentAndEnable = () => {
    setShowConsent(false)
    setErrorMsg("")
    updateMobileEgressSettings({ consentAccepted: true, enabled: true })
  }

  const handleKillSwitch = async () => {
    if (busy()) return
    setBusy(true)
    setErrorMsg("")
    try {
      updateMobileEgressSettings({ enabled: false })
      const plugin = getMobileEgressPlugin()
      const st = await plugin?.stop()
      if (st) setMobileEgressStatus(st)
    } catch {
      setErrorMsg(t(msg("Couldn't stop mobile relay. Try again.")))
    } finally {
      setBusy(false)
    }
  }

  const syncLimits = async (patch: {
    wifiOnly?: boolean
    chargingOnly?: boolean
    dailyCapMB?: number
  }) => {
    setErrorMsg("")
    const next = updateMobileEgressSettings(patch)
    const plugin = getMobileEgressPlugin()
    if (!plugin) return
    try {
      const st = await plugin.updateLimits({
        wifiOnly: next.wifiOnly,
        chargingOnly: next.chargingOnly,
        dailyCapBytes: dailyCapBytesFor(next),
      })
      if (st) setMobileEgressStatus(st)
    } catch {
      // Limits are already saved locally; native service picks them up on next start.
    }
  }

  const handleModeChange = (mode: MobileEgressMode) => {
    setErrorMsg("")
    updateMobileEgressSettings({ mode })
  }

  const handleResetUsage = async () => {
    const plugin = getMobileEgressPlugin()
    if (!plugin) return
    try {
      const st = await plugin.resetDailyUsage()
      if (st) setMobileEgressStatus(st)
    } catch {
      setErrorMsg(t(msg("Couldn't reset today's usage counter.")))
    }
  }

  const statusCopy = createMemo(() => {
    const s = settings()
    const st = status()
    if (!s.enabled) {
      return t(msg("Off — cloud browser uses standard egress."))
    }
    if (st?.state === "connected") {
      return st.activeStreams > 0
        ? t(msg("Connected · {{count}} active connections"), {
            count: st.activeStreams,
          })
        : t(msg("Connected · ready for cloud browser sessions"))
    }
    if (st?.replaced) {
      return t(
        msg(
          "Replaced — this relay was superseded and will not reconnect automatically."
        )
      )
    }
    if (
      s.mode === "live_view" &&
      !browserOpen() &&
      !st?.revoked &&
      !st?.authFailed &&
      !st?.pauseReason
    ) {
      return t(msg("Standby — connects only while Live browser view is open."))
    }
    if (!st) return t(msg("Starting…"))
    if (st.revoked) {
      return t(msg("Revoked — re-enroll this device to reconnect."))
    }
    if (st.authFailed) {
      return t(
        msg("Device authentication failed — turn off and back on to retry.")
      )
    }
    if (st.pauseReason === "wifi_required") {
      return t(msg("Paused — waiting for Wi-Fi."))
    }
    if (st.pauseReason === "charging_required") {
      return t(msg("Paused — connect charger to resume."))
    }
    if (st.pauseReason === "cap_reached") {
      return t(msg("Paused — daily data cap reached."))
    }
    if (st.pauseReason === "backgrounded") {
      return t(msg("Paused — resumes when Ditto returns to the foreground."))
    }
    if (st.pauseReason === "os_timeout") {
      return t(msg("Paused — Android's 6-hour daily background limit reached."))
    }
    if (st.state === "connecting") {
      return t(msg("Connecting to Ditto…"))
    }
    return t(msg("Disconnected · retrying automatically"))
  })

  const platformBadge = createMemo(() =>
    platform() === "ios"
      ? t(msg("iOS · Foreground / Live View only"))
      : t(msg("Android · Foreground service (up to 6h/day)"))
  )

  const toggleLabel = () => t(msg("Route cloud browser through this phone"))

  return (
    <Show when={visible()}>
      <SettingsGroup title={t(msg("Mobile Cloud Browser Network"))}>
        <div class="space-y-3" data-testid="mobile-egress-tunnel">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span
              class="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
              data-testid="mobile-egress-platform-badge"
            >
              <Smartphone class="h-3.5 w-3.5" aria-hidden="true" />
              {platformBadge()}
            </span>
            <Show when={isActivelyRunning()}>
              <Button
                variant="destructive"
                size="sm"
                class="h-8 gap-1.5"
                disabled={busy()}
                onClick={() => void handleKillSwitch()}
                data-testid="mobile-egress-kill-switch"
              >
                <Power class="h-3.5 w-3.5" aria-hidden="true" />
                <T>Disconnect now</T>
              </Button>
            </Show>
          </div>

          <SettingsRow
            title={toggleLabel()}
            description={t(
              msg(
                "Opt-in: route only your own Ditto cloud browser through this phone's network"
              )
            )}
            action={
              <Switch
                aria-label={toggleLabel()}
                checked={settings().enabled}
                disabled={busy()}
                class="min-h-11 min-w-11 justify-center"
                onChange={(checked) => void handleToggleEnabled(checked)}
              />
            }
          />

          <Show when={showConsent()}>
            <div
              class="space-y-2.5 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
              data-testid="mobile-egress-consent"
            >
              <div class="flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck class="h-4 w-4" aria-hidden="true" />
                <T>Before enabling phone egress</T>
              </div>
              <ul class="list-disc space-y-1 pl-4">
                <li>
                  <T>
                    Only your own signed-in Ditto cloud browser sessions can use
                    this relay. Traffic is never shared with third parties.
                  </T>
                </li>
                <li>
                  <T>
                    HTTPS stays end-to-end encrypted. Local network addresses
                    (RFC 1918, loopback, .local) and ports other than 80 and 443
                    are always blocked.
                  </T>
                </li>
                <li>
                  <T>
                    Using cellular data or moving locations can change your IP
                    and trigger extra sign-in checks; keep Wi-Fi only enabled at
                    home.
                  </T>
                </li>
              </ul>
              <div class="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  onClick={handleAcceptConsentAndEnable}
                  data-testid="mobile-egress-consent-confirm"
                >
                  <T>Enable on this phone</T>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowConsent(false)}
                  data-testid="mobile-egress-consent-cancel"
                >
                  <T>Cancel</T>
                </Button>
              </div>
            </div>
          </Show>

          <p
            class="text-sm text-muted-foreground"
            role="status"
            data-testid="mobile-egress-status"
          >
            {statusCopy()}
          </p>

          {/* Platform-specific run mode */}
          <div class="space-y-1.5">
            <p class="text-xs font-medium text-foreground">
              <T>When relay may run</T>
            </p>
            <div
              class="flex flex-wrap gap-2"
              role="radiogroup"
              aria-label={t(msg("When relay may run"))}
            >
              <Show
                when={platform() === "ios"}
                fallback={
                  <>
                    <Button
                      size="sm"
                      variant={
                        settings().mode === "background" ? "default" : "outline"
                      }
                      role="radio"
                      aria-checked={
                        settings().mode === "background" ? "true" : "false"
                      }
                      onClick={() => handleModeChange("background")}
                      data-testid="mobile-egress-mode-background"
                    >
                      <T>Foreground service (up to 6h/day)</T>
                    </Button>
                    <Button
                      size="sm"
                      variant={
                        settings().mode === "live_view" ? "default" : "outline"
                      }
                      role="radio"
                      aria-checked={
                        settings().mode === "live_view" ? "true" : "false"
                      }
                      onClick={() => handleModeChange("live_view")}
                      data-testid="mobile-egress-mode-live-view"
                    >
                      <T>Only while Live browser view is open</T>
                    </Button>
                  </>
                }
              >
                <Button
                  size="sm"
                  variant={
                    settings().mode === "live_view" ? "default" : "outline"
                  }
                  role="radio"
                  aria-checked={
                    settings().mode === "live_view" ? "true" : "false"
                  }
                  onClick={() => handleModeChange("live_view")}
                  data-testid="mobile-egress-mode-live-view"
                >
                  <T>While Live browser view is open</T>
                </Button>
                <Button
                  size="sm"
                  variant={
                    settings().mode === "foreground" ? "default" : "outline"
                  }
                  role="radio"
                  aria-checked={
                    settings().mode === "foreground" ? "true" : "false"
                  }
                  onClick={() => handleModeChange("foreground")}
                  data-testid="mobile-egress-mode-foreground"
                >
                  <T>While Ditto is open in foreground</T>
                </Button>
              </Show>
            </div>
          </div>

          {/* Safety guardrails: Wi-Fi only, Charging only, Daily cap */}
          <SettingsRow
            title={t(msg("Wi-Fi only"))}
            description={t(
              msg(
                "Pause immediately on cellular to avoid data charges and carrier IP jumps"
              )
            )}
            icon={<Wifi class="h-4 w-4 text-muted-foreground" />}
            action={
              <Switch
                aria-label={t(msg("Wi-Fi only"))}
                checked={settings().wifiOnly}
                class="min-h-11 min-w-11 justify-center"
                onChange={(checked) => void syncLimits({ wifiOnly: checked })}
              />
            }
          />

          <SettingsRow
            title={t(msg("Charging only"))}
            description={t(msg("Run only while this phone is plugged in"))}
            action={
              <Switch
                aria-label={t(msg("Charging only"))}
                checked={settings().chargingOnly}
                class="min-h-11 min-w-11 justify-center"
                onChange={(checked) =>
                  void syncLimits({ chargingOnly: checked })
                }
              />
            }
          />

          <div class="space-y-2 rounded-lg border border-border/70 p-3">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-medium text-foreground">
                <T>Daily data cap</T>
              </span>
              <span
                class="text-muted-foreground"
                data-testid="mobile-egress-usage"
              >
                {formatMegabytes(totalBytesToday())} /{" "}
                {settings().dailyCapMB >= 1024
                  ? "1 GB"
                  : `${settings().dailyCapMB} MB`}
              </span>
            </div>
            <div
              class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuenow={usagePercent()}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                class="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${usagePercent()}%` }}
              />
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div class="flex flex-wrap gap-1.5">
                <For each={MOBILE_EGRESS_CAP_PRESETS_MB}>
                  {(preset) => (
                    <Button
                      size="sm"
                      variant={
                        settings().dailyCapMB === preset ? "default" : "outline"
                      }
                      class="h-7 px-2.5 text-xs"
                      onClick={() => void syncLimits({ dailyCapMB: preset })}
                      data-testid={`mobile-egress-cap-${preset}`}
                    >
                      {preset >= 1024 ? "1 GB" : `${preset} MB`}
                    </Button>
                  )}
                </For>
              </div>
              <Show when={totalBytesToday() > 0}>
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs"
                  onClick={() => void handleResetUsage()}
                  data-testid="mobile-egress-reset-usage"
                >
                  <T>Reset</T>
                </Button>
              </Show>
            </div>
          </div>

          <p class="text-xs text-muted-foreground">
            <T>
              Allowlisted ports: 80 and 443 only. Local network ranges and
              metadata endpoints are always blocked.
            </T>
          </p>

          <Show when={errorMsg()}>
            <p role="alert" class="text-sm text-destructive">
              {errorMsg()}
            </p>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
