import { createMemo } from "solid-js"
import { z } from "zod"
import { useQuery } from "@tanstack/solid-query"
import { ChatAgentSchema } from "@/api/chatAgents"
import {
  type Session,
  SessionMetadataSchema,
  SessionSchema,
  ThreadKindSchema,
} from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { queryData } from "@/lib/queryData"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { isTerminalPollError } from "@/types/errors"

export const RemoteSessionRowSchema = z.object({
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

export type RemoteSessionRow = z.infer<typeof RemoteSessionRowSchema>

export const RemoteSessionsResponseSchema = z.object({
  sessions: z.array(RemoteSessionRowSchema),
})

export const REMOTE_HARNESS_DISPLAY: Record<
  string,
  { name: string; logo: string }
> = {
  "claude-code": { name: "Claude Code", logo: "claude" },
  t3code: { name: "T3 Code", logo: "" },
  gemini: { name: "Gemini", logo: "gemini" },
  grok: { name: "Grok", logo: "grok" },
  codex: { name: "Codex", logo: "codex" },
}

export function remoteHarnessDisplay(harness: string): {
  name: string
  logo: string
} {
  return REMOTE_HARNESS_DISPLAY[harness] ?? { name: harness, logo: "" }
}

/**
 * Shared live directory of active remote-control harness sessions across the
 * active graph. Both the Chats sidebar (`RemoteSessions`) and the Code tab
 * (`CodeRemotePanel`) read the same query key so presence polls are never
 * duplicated.
 */
export function useRemoteSessionsDirectory() {
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const kg = useActiveGraphKgID()
  const { user, accountScopedStateVersion } = useAuth()

  const directoryKey = () =>
    [
      "remoteSessionDirectory",
      kg(),
      user()?.uid,
      accountScopedStateVersion(),
    ] as const
  const query = useQuery(() => {
    const principal = user()
    const requestKg = kg()
    const accountVersion = accountScopedStateVersion()
    return {
      queryKey: directoryKey(),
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
          RemoteSessionsResponseSchema,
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
      refetchInterval: (q) =>
        isTerminalPollError(q.state.error) ? false : 15_000,
      staleTime: 5_000,
      enabled: kg() !== undefined && !!principal,
    }
  })

  const cached = withCachedQueryData(query, directoryKey)
  const scopedData = createMemo(() => {
    const uid = user()?.uid
    const kgID = kg()
    const accountVersion = accountScopedStateVersion()
    // A background presence poll must not hold a transition back to Code.
    // Keep validating the committed response against the active scope.
    const data = queryData(cached)
    if (
      !data ||
      !uid ||
      kgID === undefined ||
      data.scope.uid !== uid ||
      data.scope.kgID !== kgID ||
      data.scope.accountVersion !== accountVersion
    )
      return undefined
    return { data, kgID }
  })

  const rows = createMemo(() => {
    const scoped = scopedData()
    if (!scoped) return []
    return (
      scoped.data.sessions
        .filter((row) => row.kgID === scoped.kgID)
        // Keep activity order within online vs offline groups.
        .sort((left, right) => Number(right.online) - Number(left.online))
    )
  })

  const isPending = createMemo(() => {
    if (!user()?.uid || kg() === undefined) return false
    if (scopedData() !== undefined) return false
    return query.isPending || query.isFetching
  })

  const onlineCount = createMemo(
    () => rows().filter((row) => row.online).length
  )

  const sessionForRow = (row: RemoteSessionRow): Session => {
    const existing = threads.sessions().find((s) => s.id === row.threadId)
    return SessionSchema.parse({
      ...existing,
      id: row.threadId,
      title: existing?.title || row.title,
      metadata: row.metadata.remoteControl
        ? {
            ...row.metadata,
            remoteControl: {
              ...row.metadata.remoteControl,
              harness: row.harness,
            },
          }
        : row.metadata,
      type: row.metadata.inference ? "external" : "chat",
      status: "active",
      pinned: existing?.pinned ?? false,
      agentId: row.agentId,
      threadKind: row.threadKind,
      createdAt:
        row.createdAt ?? existing?.createdAt ?? new Date(0).toISOString(),
      updatedAt:
        row.updatedAt ?? existing?.updatedAt ?? new Date(0).toISOString(),
    })
  }

  const openRow = (row: RemoteSessionRow, onNavigate?: () => void) => {
    const session = sessionForRow(row)
    threads.registerThreadMetadata(session, row.agent ? [row.agent] : [])
    surfaces.openThread(row.threadId)
    onNavigate?.()
  }

  return {
    query,
    rows,
    isPending,
    onlineCount,
    activeThreadId: threads.activeThreadId,
    sessionForRow,
    openRow,
  }
}
