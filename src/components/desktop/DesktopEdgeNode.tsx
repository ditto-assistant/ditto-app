import { createSignal, onSettled, Show } from "solid-js"
import { FLAG_DITTO_EDGE } from "@/api/features"
import { formatBytes } from "@/components/modals/Settings/passport/formatters"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Switch } from "@/components/ui/switch"
import { useFeature } from "@/hooks/useFeatures"
import { msg, Plural, T, useAppLocale, useT } from "@/i18n"
import type { DesktopEdgeNodeStatus } from "@/types/desktop"

/**
 * Ditto Edge (SN-481): lets this computer hold public Ditto objects for the
 * network's shadow test. Desktop only, behind the `ditto_edge` flag, and off
 * until the person turns it on. A node that is on always shows its switch, so
 * losing the flag can never strand it running. Nothing pays yet.
 */
export default function DesktopEdgeNode() {
  const t = useT()
  const { locale } = useAppLocale()
  const api = window.dittoDesktop?.edgeNode
  const flag = useFeature(FLAG_DITTO_EDGE)
  const [status, setStatus] = createSignal<DesktopEdgeNodeStatus>()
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

  const visible = () => Boolean(api) && (flag() || status()?.enabled === true)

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

  const time = (epochMs: number) =>
    new Date(epochMs).toLocaleTimeString(locale(), {
      hour: "numeric",
      minute: "2-digit",
    })
  const label = () => t(msg("Contribute to the Ditto network (shadow test)"))

  return (
    <Show when={visible()}>
      <SettingsGroup title={t(msg("Ditto Edge"))}>
        <div class="space-y-2" data-testid="desktop-edge-node">
          <SettingsRow
            title={label()}
            description={t(msg("Shadow test: no earnings yet"))}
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
              Uses up to 2 GB of storage and some background bandwidth, and runs
              whenever Ditto is open.
            </T>
          </p>
          <p class="text-xs text-muted-foreground">
            <T>
              It holds only public Ditto files, never anything from your
              account. Ditto sees this computer's operating system, processor
              type and memory size.
            </T>
          </p>
          <p
            class="text-sm text-muted-foreground"
            role="status"
            data-testid="desktop-edge-node-status"
          >
            <Show
              when={status()?.enabled}
              fallback={
                // Unknown is not off: say nothing until the setting is read.
                <Show when={status()}>
                  <T>Off</T>
                </Show>
              }
            >
              <Show when={status()?.state === "waiting_for_lane"}>
                <T>
                  Waiting for the shadow test to open. Ditto checks again on its
                  own.
                </T>
              </Show>
              <Show when={status()?.state === "error"}>
                <T>Can't reach Ditto right now. It retries on its own.</T>
              </Show>
              <Show when={status()?.state === "running"}>
                <Show
                  when={status()?.lastPollAt}
                  fallback={<T>Connecting to Ditto</T>}
                >
                  {(lastPollAt) => (
                    <>
                      {t(msg("Holding {{size}} of {{quota}}"), {
                        size: formatBytes(status()?.heldBytes ?? 0),
                        quota: formatBytes(status()?.quotaBytes ?? 0),
                      })}
                      {" ("}
                      <Plural
                        n={status()?.heldObjects ?? 0}
                        one="1 object"
                        other="{n} objects"
                      />
                      {"). "}
                      {t(msg("Last check-in {{time}}."), {
                        time: time(lastPollAt()),
                      })}
                    </>
                  )}
                </Show>
              </Show>
            </Show>
          </p>
          <Show when={status()?.enabled && status()?.nodeId}>
            {(nodeId) => (
              <p class="text-xs text-muted-foreground">
                <T>Node ID</T> <code class="font-mono">{nodeId()}</code>
              </p>
            )}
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
