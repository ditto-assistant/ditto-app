import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Key } from "@solid-primitives/keyed"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { BrandIcon } from "@/components/shell/Brand"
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

function hostPlatformLabel(platform?: string, kind?: string): string {
  const p = (platform ?? "").trim().toLowerCase()
  if (p.includes("darwin") || p.includes("mac")) return "macOS"
  if (p.includes("linux")) return "Linux"
  if (p.includes("win")) return "Windows"
  return kind === "desktop" ? "Desktop" : "CLI"
}

export type RemoteSessionsStatus =
  | "pending"
  | "empty"
  | "has-sessions"
  | "stale"
  | "error"

/**
 * Live Remote Control sessions inside the Code tab sidebar.
 *
 * Surfaces Claude Code, Codex, Grok, and other linked-host sessions right
 * above the user's cloud Code tasks so desktop, web, and mobile share one
 * unified control plane. Renders nothing when no remote sessions exist.
 */
export function CodeRemoteSessionsSection(props: {
  onNavigate?: () => void
  onStatusChange?: (status: RemoteSessionsStatus) => void
}): JSX.Element {
  const t = useT()
  const directory = useRemoteSessionsDirectory()
  const [collapsed, setCollapsed] = createSignal(false)

  const rows = directory.rows
  const onlineCount = directory.onlineCount
  const isStale = () => rows().length > 0 && directory.query.isError
  const status = createMemo<RemoteSessionsStatus>(() => {
    if (rows().length > 0) {
      return directory.query.isError ? "stale" : "has-sessions"
    }
    if (directory.isPending()) return "pending"
    if (directory.query.isError) return "error"
    return "empty"
  })

  createEffect(status, (next) => {
    props.onStatusChange?.(next)
  })
  onCleanup(() => props.onStatusChange?.("empty"))

  const bodyId = "code-remote-sessions-list"

  return (
    <Show
      when={rows().length > 0}
      fallback={
        <Show when={status() === "error"}>
          <p
            class="studio-sidebar-status"
            role="status"
            data-testid="code-remote-sessions-error"
          >
            <T>Couldn't load remote sessions.</T>{" "}
            <button
              type="button"
              class="code-link"
              onClick={() => directory.query.refetch()}
            >
              <T>Retry</T>
            </button>
          </p>
        </Show>
      }
    >
      <section
        class="studio-section code-repo-section code-remote-section"
        aria-label={t(msg("Remote sessions"))}
        data-testid="code-remote-sessions-section"
      >
        <div class="studio-section-head">
          <button
            type="button"
            class="studio-section-toggle"
            aria-expanded={!collapsed() ? "true" : "false"}
            aria-controls={bodyId}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            <span>
              <T>Remote sessions</T>
            </span>
            <Show when={onlineCount() > 0}>
              <span
                class="code-active-count code-remote-online-count"
                aria-label={t(msg("{{count}} online"), {
                  count: onlineCount(),
                })}
              >
                {onlineCount()}
              </span>
            </Show>
            <BrandIcon name="down" size={12} />
          </button>
          <span class="studio-section-actions">
            <button
              type="button"
              class="studio-icon-button studio-section-action"
              aria-label={t(msg("Manage connected devices"))}
              title={t(msg("Manage connected devices"))}
              onClick={() => {
                requestSettings("ditto-code")
                props.onNavigate?.()
              }}
            >
              <BrandIcon name="sliders" size={14} />
            </button>
          </span>
        </div>
        <div
          id={bodyId}
          class="studio-section-body"
          hidden={collapsed()}
          style={{ display: collapsed() ? "none" : undefined }}
        >
          <Show when={isStale()}>
            <p
              class="studio-sidebar-status code-remote-stale"
              role="status"
              data-testid="code-remote-sessions-stale"
            >
              <T>Refresh failed — showing last known status.</T>{" "}
              <button
                type="button"
                class="code-link"
                onClick={() => directory.query.refetch()}
              >
                <T>Retry</T>
              </button>
            </p>
          </Show>
          <Key each={rows()} by="threadId">
            {(row) => {
              const display = () => remoteHarnessDisplay(row().harness)
              const session = () => directory.sessionForRow(row())
              const active = () => directory.activeThreadId() === row().threadId
              return (
                <div
                  class={[
                    "studio-recent-row code-task-row code-remote-row",
                    { "is-selected": active() },
                  ]}
                >
                  <button
                    type="button"
                    class="studio-recent"
                    aria-current={active() ? "page" : undefined}
                    data-code-remote-session-id={row().sessionId}
                    data-online={row().online ? "true" : "false"}
                    onClick={() => directory.openRow(row(), props.onNavigate)}
                  >
                    <span
                      class="code-status-dot code-remote-dot"
                      data-online={row().online ? "true" : "false"}
                      role="img"
                      aria-label={
                        row().online ? t(msg("Online")) : t(msg("Offline"))
                      }
                    />
                    <Show when={display().logo}>
                      <ConnectorLogo
                        logoKey={display().logo}
                        size={14}
                        decorative
                      />
                    </Show>
                    <span class="code-task-title">
                      {session().title}
                      <span class="code-task-origin">
                        {display().name} · {row().host}
                      </span>
                    </span>
                    <span
                      class={["code-task-age", { "is-active": row().online }]}
                    >
                      {row().online ? t(msg("Live")) : t(msg("Offline"))}
                    </span>
                  </button>
                </div>
              )
            }}
          </Key>
        </div>
      </section>
    </Show>
  )
}

/**
 * Start-view strip on `/code` surfacing connected host machines and quick-jump
 * cards for live remote harness sessions (Claude Code, Codex, Grok, etc.).
 * Keeps the start screen uncluttered when the user has neither linked hosts
 * nor active remote sessions.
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
  const visible = () => hosts().length > 0 || sessions().length > 0

  return (
    <Show when={visible()}>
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
            onClick={() =>
              requestSettings(
                isLocalComputerSettingsVisible()
                  ? "local-computer"
                  : "ditto-code"
              )
            }
          >
            <T>Devices</T>
          </button>
        </div>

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
    </Show>
  )
}
