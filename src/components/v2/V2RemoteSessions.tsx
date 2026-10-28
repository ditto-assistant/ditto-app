import { createEffect, createMemo, onCleanup, Show, untrack } from "solid-js"
import { z } from "zod"
import { Key } from "@solid-primitives/keyed"
import { ChatAgentSchema } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  SessionMetadataSchema,
  SessionSchema,
  ThreadKindSchema,
} from "@/api/sessions"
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
      agentId: z.string().optional(),
      agent: ChatAgentSchema.optional(),
      threadKind: ThreadKindSchema.optional(),
      createdAt: z.string().optional(),
      updatedAt: z.string().optional(),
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
export default function V2RemoteSessions(props: {
  onNavigate?: () => void
  harness?: string
  excludeHarnesses?: string[]
  compact?: boolean
  onThreadIds?: (ids: string[]) => void
}) {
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
    return (
      (untrack(() => query.data)?.sessions ?? [])
        .filter((row) => row.kgID === (kg() ?? ""))
        // Stable sort retains the server's activity order inside each group,
        // while disconnected history cannot bury the sessions one can control.
        .sort((left, right) => Number(right.online) - Number(left.online))
    )
  })
  const groups = createMemo(() =>
    [
      { id: "claude-code", name: "Claude Code", logo: "claude" },
      { id: "codex", name: "Codex", logo: "codex" },
      { id: "grok", name: "Grok", logo: "grok" },
      ...[...new Set(rows().map((row) => row.harness))]
        .filter((id) => !["claude-code", "codex", "grok"].includes(id))
        .map((id) => ({ id, name: id, logo: "" })),
    ]
      .map((group) => ({
        ...group,
        rows: rows().filter((row) => row.harness === group.id),
      }))
      .filter(
        (group) =>
          group.rows.length &&
          (!props.harness || group.id === props.harness) &&
          !props.excludeHarnesses?.includes(group.id)
      )
  )
  createEffect(() =>
    props.onThreadIds?.(
      groups().flatMap((group) => group.rows.map((row) => row.threadId))
    )
  )
  onCleanup(() => props.onThreadIds?.([]))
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
      <Key each={groups()} by="id">
        {(group) => (
          <section
            class="v2-studio-chat-group"
            aria-label={`${group().name} remote sessions`}
          >
            <Show when={!props.compact}>
              <div class="v2-studio-group-label">
                <span class="v2-studio-group-name">
                  <Show when={group().logo}>
                    <ConnectorLogo
                      logoKey={group().logo}
                      size={18}
                      decorative
                    />
                  </Show>
                  <span class="v2-studio-group-title">{group().name}</span>
                </span>
              </div>
            </Show>
            <Key each={group().rows} by="threadId">
              {(row) => {
                const session = () =>
                  SessionSchema.parse({
                    ...threads.sessions().find((s) => s.id === row().threadId),
                    id: row().threadId,
                    title: row().title,
                    metadata: row().metadata.remoteControl
                      ? {
                          ...row().metadata,
                          remoteControl: {
                            ...row().metadata.remoteControl,
                            harness: row().harness,
                          },
                        }
                      : row().metadata,
                    type: row().metadata.inference ? "external" : "chat",
                    status: "active",
                    pinned:
                      threads.sessions().find((s) => s.id === row().threadId)
                        ?.pinned ?? false,
                    agentId: row().agentId,
                    threadKind: row().threadKind,
                    createdAt:
                      row().createdAt ??
                      threads.sessions().find((s) => s.id === row().threadId)
                        ?.createdAt ??
                      new Date(0).toISOString(),
                    updatedAt:
                      row().updatedAt ??
                      threads.sessions().find((s) => s.id === row().threadId)
                        ?.updatedAt ??
                      new Date(0).toISOString(),
                  })
                return (
                  <button
                    type="button"
                    class="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                    data-remote-session-id={row().sessionId}
                    aria-current={
                      threads.activeThreadId() === row().threadId
                        ? "page"
                        : undefined
                    }
                    onClick={() => {
                      threads.registerThreadMetadata(
                        session(),
                        row().agent ? [row().agent!] : []
                      )
                      surfaces.openThread(row().threadId)
                      props.onNavigate?.()
                    }}
                  >
                    <span class="w-full truncate text-sm">{row().title}</span>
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
