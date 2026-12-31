import { createMemo, For, Show } from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  remoteHarnessDisplay,
  useRemoteSessionsDirectory,
} from "@/hooks/useRemoteSessionsDirectory"
import { useHosts } from "@/hooks/useSessionControl"
import { msg, T, useT } from "@/i18n"
import { isLocalComputerSettingsVisible } from "@/lib/localComputerSettings"
import { sessionConnectionLabel } from "@/lib/remoteSessions"
import type { JSX } from "@solidjs/web"

const MAX_START_SESSIONS = 4

function deviceSettingsTab() {
  return isLocalComputerSettingsVisible() ? "local-computer" : "ditto-code"
}

function hostPlatformLabel(platform?: string, kind?: string): string {
  const p = (platform ?? "").trim().toLowerCase()
  if (p.includes("darwin") || p.includes("mac")) return "macOS"
  if (p.includes("linux")) return "Linux"
  if (p.includes("win")) return "Windows"
  return kind === "desktop" ? "Desktop" : "CLI"
}

/**
 * Connected host machines and quick-jump cards for live remote harness
 * sessions (Claude Code, Codex, Grok, etc.), on Code's "Your computers" view.
 */
export function CodeConnectedHostsStrip(): JSX.Element {
  const t = useT()
  const hostsState = useHosts()
  const directory = useRemoteSessionsDirectory()

  const hosts = createMemo(() =>
    [...(hostsState.hosts() ?? [])].sort(
      (a, b) =>
        Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)
    )
  )
  const onlineHosts = createMemo(
    () => hosts().filter((host) => host.online).length
  )
  const sessions = directory.rows
  const topSessions = createMemo(() => sessions().slice(0, MAX_START_SESSIONS))

  return (
    <section
      class="code-remote-strip"
      aria-label={t(msg("Connected machines and remote sessions"))}
      data-testid="code-remote-strip"
    >
      <div class="code-remote-strip-head">
        <div class="code-remote-strip-summary">
          <h2>
            <T>Remote control</T>
          </h2>
          <span class="code-remote-strip-counts">
            <Show when={hosts().length > 0}>
              <span>
                {onlineHosts() > 0
                  ? t(msg("{{online}} of {{total}} machines online"), {
                      online: onlineHosts(),
                      total: hosts().length,
                    })
                  : t(msg("{{total}} machines offline"), {
                      total: hosts().length,
                    })}
              </span>
            </Show>
            <Show when={sessions().length > 0}>
              <span>
                {directory.onlineCount() > 0
                  ? t(msg("{{count}} live"), {
                      count: directory.onlineCount(),
                    })
                  : t(msg("{{count}} sessions"), {
                      count: sessions().length,
                    })}
              </span>
            </Show>
          </span>
        </div>
        <button
          type="button"
          class="code-remote-strip-manage"
          onClick={() => requestSettings(deviceSettingsTab())}
        >
          <T>Devices</T>
        </button>
      </div>

      <Show
        when={
          hosts().length === 0 &&
          sessions().length === 0 &&
          hostsState.hosts() !== undefined &&
          !directory.isPending() &&
          !directory.query.isError
        }
      >
        <p class="code-remote-empty">
          <T>
            No computers connected yet. Connect one from Devices to run tasks on
            it and see its sessions here.
          </T>
        </p>
      </Show>

      <Show when={hostsState.hosts() === undefined && hostsState.query.isError}>
        <p class="code-remote-empty" role="status">
          <T>Couldn’t load computers.</T>{" "}
          <button
            type="button"
            class="code-link"
            onClick={() => void hostsState.query.refetch()}
          >
            <T>Retry</T>
          </button>
        </p>
      </Show>

      <Show when={sessions().length === 0 && directory.query.isError}>
        <p class="code-remote-empty" role="status">
          <T>Couldn't load remote sessions.</T>{" "}
          <button
            type="button"
            class="code-link"
            onClick={() => void directory.query.refetch()}
          >
            <T>Retry</T>
          </button>
        </p>
      </Show>

      <Show when={hosts().length > 0}>
        <div class="code-remote-hosts" role="list">
          <For each={hosts()}>
            {(host) => (
              <div
                class="code-remote-host-pill"
                role="listitem"
                data-host-id={host.id}
                data-online={host.online ? "true" : "false"}
              >
                <span
                  class="code-status-dot code-remote-dot"
                  data-online={host.online ? "true" : "false"}
                  aria-hidden="true"
                />
                <span class="code-remote-host-name">{host.name}</span>
                <span class="code-remote-host-meta">
                  {hostPlatformLabel(host.platform, host.kind)}
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={topSessions().length > 0}>
        <div class="code-remote-cards">
          <For each={topSessions()}>
            {(row) => {
              const display = () => remoteHarnessDisplay(row.harness)
              const session = () => directory.sessionForRow(row)
              return (
                <button
                  type="button"
                  class="code-remote-card"
                  data-remote-card-id={row.sessionId}
                  data-online={row.online ? "true" : "false"}
                  onClick={() => directory.openRow(row)}
                >
                  <div class="code-remote-card-top">
                    <span class="code-remote-card-harness">
                      <Show when={display().logo}>
                        <ConnectorLogo
                          logoKey={display().logo}
                          size={15}
                          decorative
                        />
                      </Show>
                      <span>{display().name}</span>
                    </span>
                    <span
                      class={[
                        "code-remote-card-state",
                        { "is-online": row.online },
                      ]}
                    >
                      <span
                        class="code-status-dot code-remote-dot"
                        data-online={row.online ? "true" : "false"}
                        aria-hidden="true"
                      />
                      {row.online ? t(msg("Online")) : t(msg("Offline"))}
                    </span>
                  </div>
                  <strong class="code-remote-card-title">
                    {session().title}
                  </strong>
                  <span class="code-remote-card-meta">
                    {row.host} · {sessionConnectionLabel(session())}
                  </span>
                </button>
              )
            }}
          </For>
        </div>
      </Show>
    </section>
  )
}
