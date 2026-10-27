import { createMemo, For, Show, untrack } from "solid-js"
import { z } from "zod"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { type Session, SessionMetadataSchema } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useThreads } from "@/hooks/useThreads"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { sessionConnectionLabel } from "@/lib/remoteSessions"
import { T } from "@/i18n"

const schema = z.object({
  sessions: z.array(
    z.object({
      threadId: z.string(),
      sessionId: z.string(),
      title: z.string(),
      kgID: z.string(),
      harness: z.string(),
      host: z.string(),
      online: z.boolean(),
      metadata: SessionMetadataSchema,
    })
  ),
})

/** Live launches are discoverable independently of paginated chat recents. */
export default function V2RemoteSessions(props: { onNavigate?: () => void }) {
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const kg = useActiveGraphKgID()
  const query = useDittoQuery({
    queryKey: "remoteSessionDirectory",
    url: "/api/v5/sessions/active",
    schema,
    refetchInterval: 15_000,
    staleTime: 5_000,
    enabled: () => kg() !== undefined,
  })
  const rows = createMemo(() => {
    void query.dataUpdatedAt
    if (kg() === undefined) return []
    return (untrack(() => query.data)?.sessions ?? []).filter(
      (row) => row.kgID === (kg() ?? "")
    )
  })
  const groups = createMemo(() =>
    [
      { id: "claude-code", name: "Claude Code", logo: "claude" },
      { id: "codex", name: "Codex", logo: "codex" },
      { id: "grok", name: "Grok", logo: "grok" },
    ]
      .map((group) => ({
        ...group,
        rows: rows().filter((row) => row.harness === group.id),
      }))
      .filter((group) => group.rows.length)
  )
  return (
    <div data-testid="remote-session-directory">
      <Show when={query.isError}>
        <p class="v2-studio-sidebar-status" role="status">
          <T>Remote sessions could not be refreshed.</T>{" "}
          <button
            type="button"
            class="min-h-11 underline"
            onClick={() => void query.refetch()}
          >
            <T>Retry</T>
          </button>
        </p>
      </Show>
      <For each={groups()}>
        {(group) => (
          <section
            class="v2-studio-chat-group"
            aria-label={`${group.name} remote sessions`}
          >
            <div class="v2-studio-group-label">
              <span class="v2-studio-group-name">
                <ConnectorLogo logoKey={group.logo} size={18} decorative />
                <span class="v2-studio-group-title">{group.name}</span>
              </span>
            </div>
            <For each={group.rows}>
              {(row) => {
                const session = (): Session =>
                  ({
                    id: row.threadId,
                    title: row.title,
                    metadata: row.metadata,
                    type: row.metadata.inference ? "external" : "chat",
                    status: "active",
                    pinned: false,
                    createdAt: "",
                    updatedAt: "",
                  }) as Session
                return (
                  <button
                    type="button"
                    class="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                    data-remote-session-id={row.sessionId}
                    aria-current={
                      threads.activeThreadId() === row.threadId
                        ? "page"
                        : undefined
                    }
                    onClick={() => {
                      threads.registerThreadMetadata(session())
                      surfaces.openThread(row.threadId)
                      props.onNavigate?.()
                    }}
                  >
                    <span class="w-full truncate text-sm">{row.title}</span>
                    <span class="w-full truncate text-xs text-muted-foreground">
                      {sessionConnectionLabel(session())} ·{" "}
                      {row.online ? "Online" : "Offline"} · {row.host}
                    </span>
                  </button>
                )
              }}
            </For>
          </section>
        )}
      </For>
    </div>
  )
}
