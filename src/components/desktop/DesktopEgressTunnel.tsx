import { createSignal, onSettled, Show } from "solid-js"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Switch } from "@/components/ui/switch"
import { msg, T, useT } from "@/i18n"
import type { DesktopEgressTunnelStatus } from "@/types/desktop"

/**
 * Lets the user control whether their Ditto cloud computer browser routes
 * outbound web traffic through this Ditto Desktop app (using their residential
 * IP, locale, and timezone while blocking all local/LAN addresses and non-web
 * ports).
 */
export default function DesktopEgressTunnel() {
  const t = useT()
  const api = window.dittoDesktop?.egressTunnel
  const [status, setStatus] = createSignal<DesktopEgressTunnelStatus>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const [loadFailed, setLoadFailed] = createSignal(false)

  onSettled(() => {
    if (!api) return
    const unreadable = () => {
      if (!status()) setLoadFailed(true)
    }
    void api.status().then((result) => {
      if (result?.ok) setStatus(result.value)
      else unreadable()
    }, unreadable)
    return api.onStatus((next) => {
      setLoadFailed(false)
      setStatus(next)
    })
  })

  const toggle = async (enabled: boolean) => {
    if (!api || busy()) return
    setBusy(true)
    setFailed(false)
    try {
      const result = await api.setEnabled(enabled)
      if (result?.ok) setStatus(result.value)
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const label = () => t(msg("Route cloud browser through this computer"))

  return (
    <Show when={Boolean(api)}>
      <SettingsGroup title={t(msg("Cloud Browser Network"))}>
        <div class="space-y-2" data-testid="desktop-egress-tunnel">
          <SettingsRow
            title={label()}
            description={t(
              msg(
                "Use your home network, locale, and timezone for Ditto's cloud browser"
              )
            )}
            action={
              <Switch
                aria-label={label()}
                checked={status()?.enabled ?? false}
                disabled={busy() || !status()}
                class="min-h-11 min-w-11 justify-center"
                onChange={(enabled) => void toggle(enabled)}
              />
            }
          />
          <p class="text-xs text-muted-foreground">
            <T>
              HTTPS traffic stays end-to-end encrypted between the cloud browser
              and websites. Local network addresses and non-web ports are always
              blocked.
            </T>
          </p>
          <p
            class="text-sm text-muted-foreground"
            role="status"
            data-testid="desktop-egress-tunnel-status"
          >
            <Show
              when={status()?.enabled}
              fallback={
                <Show when={status()}>
                  <T>Off — cloud browser uses standard cloud egress.</T>
                </Show>
              }
            >
              <Show when={status()?.state === "connected"}>
                {status()?.activeStreams
                  ? t(msg("Connected · {{count}} active connections"), {
                      count: status()?.activeStreams ?? 0,
                    })
                  : t(msg("Connected · ready for cloud browser sessions"))}
              </Show>
              <Show when={status()?.state === "connecting"}>
                <T>Connecting to Ditto…</T>
              </Show>
              <Show when={status()?.state === "disconnected"}>
                <Show
                  when={status()?.revoked}
                  fallback={
                    <Show
                      when={status()?.authFailed}
                      fallback={<T>Disconnected · retrying automatically</T>}
                    >
                      <T>
                        Device authentication failed — turn off and back on to
                        retry.
                      </T>
                    </Show>
                  }
                >
                  <T>
                    Revoked — re-enroll this computer, then turn off and back on
                    to reconnect.
                  </T>
                </Show>
              </Show>
            </Show>
          </p>
          <Show
            when={status()?.enabled && (status()?.timezone || status()?.locale)}
          >
            <p class="text-xs text-muted-foreground">
              {[status()?.platform, status()?.locale, status()?.timezone]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </Show>
          <Show when={loadFailed()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>Couldn't load this setting. Reopen Settings to try again.</T>
            </p>
          </Show>
          <Show when={failed()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>Couldn't change this setting. Try again.</T>
            </p>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
