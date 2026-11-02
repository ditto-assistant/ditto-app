import { createEffect, createMemo, onCleanup, Show } from "solid-js"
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
import { useQuery } from "@tanstack/solid-query"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { queryData } from "@/lib/queryData"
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
export default function RemoteSessions(props: {
  onNavigate?: () => void
  harness?: string
  excludeHarnesses?: string[]
  compact?: boolean
  onThreadIds?: (ids: string[]) => void
}) {
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const kg = useActiveGraphKgID()
  const { user, accountScopedStateVersion } = useAuth()
  const query = useQuery(() => {
    const principal = user()
    const requestKg = kg()
    const accountVersion = accountScopedStateVersion()
    return {
      queryKey: [
        "remoteSessionDirectory",
        requestKg,
        principal?.uid,
        accountVersion,
      ],
      queryFn: async ({ signal }) => {
        if (!principal) throw new Error("Not authenticated")
        // Bind publication to the same principal/scope as this query's fetch,
        // including a retry whose options outlived an account switch.
        const publishTitles =
          principal?.uid === user()?.uid &&
          requestKg === kg() &&
          accountVersion === accountScopedStateVersion()
            ? threads.captureDirectoryTitleUpdate()
            : () => {}
        const data = await fetchDittoAPIOrThrow(
          `/api/v5/sessions/active?${new URLSearchParams({ graphKgId: requestKg ?? "" })}`,
          schema,
          {
            signal,
            user: principal ?? undefined,
          }
        )
        if (!signal.aborted) publishTitles(data.sessions)
        return {
          ...data,
          scope: { uid: principal?.uid, kgID: requestKg, accountVersion },
        }
      },
      refetchInterval: 15_000,
      staleTime: 5_000,
      enabled: kg() !== undefined && !!principal,
    }
  })
  const rows = createMemo(() => {
    const uid = user()?.uid
    const kgID = kg()
    const accountVersion = accountScopedStateVersion()
    const data = queryData(query)
    if (
      !data ||
      !uid ||
      kgID === undefined ||
      data.scope.uid !== uid ||
      data.scope.kgID !== kgID ||
      data.scope.accountVersion !== accountVersion
    )
      return []
    return (
      data.sessions
        .filter((row) => row.kgID === kgID)
        // Keep activity order within each group.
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
  createEffect(
    () => groups().flatMap((group) => group.rows.map((row) => row.threadId)),
    (threadIds) => {
      props.onThreadIds?.(threadIds)
    }
  )
  onCleanup(() => props.onThreadIds?.([]))
  return (
    <div data-testid="remote-session-directory">
      <Show when={query.isError}>
        <p class="studio-sidebar-status" role="status">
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
                const session = () =>
                  SessionSchema.parse({
                    ...threads.sessions().find((s) => s.id === row().threadId),
                    id: row().threadId,
                    title:
                      threads.sessions().find((s) => s.id === row().threadId)
                        ?.title || row().title,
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
