import { createEffect, createMemo, onCleanup, Show } from "solid-js"
import { Key } from "@solid-primitives/keyed"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  remoteHarnessDisplay,
  useRemoteSessionsDirectory,
} from "@/hooks/useRemoteSessionsDirectory"
import { sessionConnectionLabel } from "@/lib/remoteSessions"
import { T } from "@/i18n"

/** Live launches are discoverable independently of paginated chat recents. */
export default function RemoteSessions(props: {
  onNavigate?: () => void
  harness?: string
  excludeHarnesses?: string[]
  compact?: boolean
  onThreadIds?: (ids: string[]) => void
}) {
  const directory = useRemoteSessionsDirectory()
  const groups = createMemo(() =>
    [
      { id: "claude-code", ...remoteHarnessDisplay("claude-code") },
      { id: "gemini", ...remoteHarnessDisplay("gemini") },
      { id: "grok", ...remoteHarnessDisplay("grok") },
      { id: "codex", ...remoteHarnessDisplay("codex") },
      ...[...new Set(directory.rows().map((row) => row.harness))]
        .filter(
          (id) => !["claude-code", "gemini", "grok", "codex"].includes(id)
        )
        .map((id) => ({ id, ...remoteHarnessDisplay(id) })),
    ]
      .map((group) => ({
        ...group,
        rows: directory.rows().filter((row) => row.harness === group.id),
      }))
      .filter(
        (group) =>
          group.rows.length &&
          (!props.harness || group.id === props.harness) &&
          !props.excludeHarnesses?.includes(group.id)
      )
  )
  createEffect(
    () => groups().flatMap((group) => group.rows.map((row) => row.threadId)),
    (threadIds) => {
      props.onThreadIds?.(threadIds)
    }
  )
  onCleanup(() => props.onThreadIds?.([]))
  return (
    <div data-testid="remote-session-directory">
      <Show when={directory.query.isError}>
        <p class="studio-sidebar-status" role="status">
          <T>Remote sessions could not be refreshed.</T>{" "}
          <button
            type="button"
            class="min-h-11 underline"
            onClick={() => void directory.query.refetch()}
          >
            <T>Retry</T>
          </button>
        </p>
      </Show>
      <Key each={groups()} by="id">
        {(group) => (
          <section
            class="studio-chat-group"
            aria-label={`${group().name} remote sessions`}
          >
            <Show when={!props.compact}>
              <div class="studio-group-label">
                <span class="studio-group-name">
                  <Show when={group().logo}>
                    <ConnectorLogo
                      logoKey={group().logo}
                      size={18}
                      decorative
                    />
                  </Show>
                  <span class="studio-group-title">{group().name}</span>
                </span>
              </div>
            </Show>
            <Key each={group().rows} by="threadId">
              {(row) => {
                const session = () => directory.sessionForRow(row())
                return (
                  <button
                    type="button"
                    class="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                    data-remote-session-id={row().sessionId}
                    aria-current={
                      directory.activeThreadId() === row().threadId
                        ? "page"
                        : undefined
                    }
                    onClick={() => directory.openRow(row(), props.onNavigate)}
                  >
                    <span class="w-full truncate text-sm">
                      {session().title}
                    </span>
                    <span class="w-full truncate text-xs text-muted-foreground">
                      {sessionConnectionLabel(session())} ·{" "}
                      {row().online ? "Online" : "Offline"} · {row().host}
                    </span>
                  </button>
                )
              }}
            </Key>
          </section>
        )}
      </Key>
    </div>
  )
}
