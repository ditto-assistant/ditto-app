import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createMemo, createSignal } from "solid-js"

import {
  type ChatSidebarDiscordAccount,
  ChatSidebarDiscordDirectorySchema,
  chatSidebarDiscordDirectoryUrl,
} from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAppScopedThreads } from "@/hooks/useAppScopedThreads"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { queryData } from "@/lib/queryData"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"

export interface CloudDiscordDirectoryQuery {
  sessions: Accessor<Session[]>
  accounts: Accessor<ChatSidebarDiscordAccount[]>
  desktopOnline: Accessor<boolean | undefined>
  truncated: Accessor<boolean>
  isPending: Accessor<boolean>
  isFetching: Accessor<boolean>
  isError: Accessor<boolean>
  hasNextPage: Accessor<boolean>
  fetchNextPage: () => Promise<unknown>
  refetch: () => Promise<unknown>
}

function isEndpointUnavailable(error: unknown): boolean {
  if (error instanceof DittoHTTPError || error instanceof DittoBackendError) {
    return error.status === 404 || error.status === 405 || error.status === 501
  }
  return false
}

/**
 * Loads the complete Discord sidebar directory (all synced DMs, servers,
 * categories, channels, threads, and Ditto Bot chats) in one metadata-only
 * request via `GET /api/v3/users/{uid}/chat-sidebar/discord-directory`.
 *
 * Gracefully falls back to `useAppScopedThreads({ provider: "discord" })` when
 * talking to an older backend that does not expose `/discord-directory` yet or
 * when rendered in an isolated unit test without `QueryClientProvider`.
 */
export function useCloudDiscordDirectory(options: {
  search: Accessor<string>
  enabled?: Accessor<boolean>
}): CloudDiscordDirectoryQuery {
  const { user } = useAuth()
  const [endpointUnsupported, setEndpointUnsupported] = createSignal(false)

  let hasQueryClient = false
  try {
    useQueryClient()
    hasQueryClient = true
  } catch {
    hasQueryClient = false
  }

  let activeKgID: Accessor<string | undefined> = () => ""
  if (hasQueryClient) {
    try {
      activeKgID = useActiveGraphKgID()
    } catch {
      hasQueryClient = false
    }
  }

  createEffect(
    () => `${user()?.uid ?? ""}::${activeKgID() ?? ""}`,
    () => {
      setEndpointUnsupported(false)
    }
  )

  const enabled = () =>
    (options.enabled?.() ?? true) && !!user()?.uid && activeKgID() !== undefined

  const useDirectoryEndpoint = () =>
    hasQueryClient && !endpointUnsupported() && enabled()

  const directoryQuery = hasQueryClient
    ? useQuery(() => {
        const uid = user()?.uid ?? ""
        const kgID = activeKgID() ?? ""
        return {
          queryKey: ["sessions", kgID, uid, "discord-directory"] as const,
          queryFn: async () => {
            try {
              return await fetchDittoAPIOrThrow(
                () => chatSidebarDiscordDirectoryUrl(uid, kgID),
                ChatSidebarDiscordDirectorySchema,
                { expectedUserID: uid }
              )
            } catch (error) {
              if (isEndpointUnavailable(error)) {
                setEndpointUnsupported(true)
                return null
              }
              throw error
            }
          },
          enabled: useDirectoryEndpoint(),
          staleTime: 30 * 1000,
          gcTime: 5 * 60 * 1000,
          retry: false,
        }
      })
    : null

  const fallbackEnabled = () =>
    (options.enabled?.() ?? true) && (!hasQueryClient || endpointUnsupported())

  const fallbackLane = useAppScopedThreads({
    provider: () => "discord",
    agentId: () => "",
    search: options.search,
    enabled: fallbackEnabled,
  })

  const usingFallback = () => !hasQueryClient || endpointUnsupported()

  const directoryPayload = createMemo(() => {
    if (usingFallback() || !directoryQuery) return undefined
    return queryData(directoryQuery) ?? undefined
  })

  const sessions = createMemo<Session[]>(() => {
    if (usingFallback()) return fallbackLane.sessions()
    return directoryPayload()?.items ?? []
  })

  const accounts = createMemo<ChatSidebarDiscordAccount[]>(() => {
    if (usingFallback()) return []
    return directoryPayload()?.accounts ?? []
  })

  const desktopOnline = createMemo<boolean | undefined>(() => {
    if (usingFallback()) return undefined
    return directoryPayload()?.desktopOnline
  })

  return {
    sessions,
    accounts,
    desktopOnline,
    truncated: () => Boolean(directoryPayload()?.truncated),
    isPending: () =>
      usingFallback()
        ? fallbackLane.isPending()
        : Boolean(directoryQuery?.isPending),
    isFetching: () =>
      usingFallback()
        ? fallbackLane.isFetching()
        : Boolean(directoryQuery?.isFetching),
    isError: () =>
      usingFallback()
        ? fallbackLane.isError()
        : Boolean(directoryQuery?.isError),
    hasNextPage: () => (usingFallback() ? fallbackLane.hasNextPage() : false),
    fetchNextPage: () =>
      usingFallback() ? fallbackLane.fetchNextPage() : Promise.resolve(),
    refetch: () =>
      usingFallback()
        ? fallbackLane.refetch()
        : (directoryQuery?.refetch() ?? Promise.resolve()),
  }
}
