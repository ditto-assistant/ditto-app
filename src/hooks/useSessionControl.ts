import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import {
  answerSessionPrompt,
  type CommandCatalog,
  CommandCatalogSchema,
  getSessionControl,
  type Host,
  HostListSchema,
  interruptSessionTurn,
  type SessionControl,
  SessionControlSchema,
  sessionPath,
  submitSessionTurn,
  type SubmitTurnParams,
} from "@/api/sessionControl"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const SESSION_CONTROL_QUERY_KEY = "sessionControl"
export const SESSION_COMMANDS_QUERY_KEY = "sessionCommands"
export const HOSTS_QUERY_KEY = "hosts"

/** Presence and turn state change on the host's schedule; poll while open. */
export const SESSION_CONTROL_POLL_MS = 15_000
export const HOSTS_POLL_MS = 30_000

/**
 * Key prefix for a thread's placement query. `useDittoQuery` appends the
 * account id, so invalidating this prefix reaches the live entry.
 */
export function sessionControlKey(threadId: string) {
  return [SESSION_CONTROL_QUERY_KEY, threadId] as const
}

export function sessionCommandsKey(threadId: string) {
  return [SESSION_COMMANDS_QUERY_KEY, threadId] as const
}

/*
 * Every hook here returns the query for status flags plus a query-cache
 * projection of its data. Consumers read the projection, never `query.data`:
 * HomeScreen sits under the app-root Suspense and the Devices section under
 * the Settings boundary, and a resource read of a query that has no data yet
 * subscribes that boundary to the resource's next load, which remounts the
 * whole shell (see useThreads.sortedSessions for the same rule). `dataUpdatedAt`
 * is a plain store read that keeps the projection reactive.
 */

/**
 * Placement + host presence for a Router session thread. Enabled only for
 * inference-endpoint threads (the caller decides), polled every 15 s while the
 * thread is open so an offline laptop or a finished turn shows up without a
 * reload. Realtime frames can invalidate the key later without changing
 * consumers.
 */
export function useSessionControl(
  threadId: Accessor<string | null | undefined>,
  enabled: Accessor<boolean> = () => true
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: () => sessionControlKey(threadId() ?? ""),
    url: () => sessionPath(threadId() ?? ""),
    schema: SessionControlSchema,
    enabled: () => Boolean(threadId()) && enabled(),
    refetchInterval: SESSION_CONTROL_POLL_MS,
    staleTime: 5_000,
    retry: 1,
  })
  const control = createMemo<SessionControl | undefined>(() => {
    void query.dataUpdatedAt
    const uid = user()?.uid
    const id = threadId()
    if (!uid || !id) return undefined
    return queryClient.getQueryData<SessionControl>([
      ...sessionControlKey(id),
      uid,
    ])
  })
  return { query, control }
}

export function useSubmitSessionTurn(threadId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (params: SubmitTurnParams) =>
      submitSessionTurn(threadId(), params),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: sessionControlKey(threadId()),
      })
    },
  }))
}

/** Explicitly recheck presence without attempting another turn. */
export function useCheckSessionConnection(threadId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async () => {
    const id = threadId()
    const uid = user()?.uid
    if (!uid) return undefined
    // Start a new request rather than reusing a poll started before delivery
    // failed. Only the captured account/session cache entry receives it.
    const fresh = await getSessionControl(id)
    queryClient.setQueryData([...sessionControlKey(id), uid], fresh)
    return fresh
  }
}

export function useInterruptSessionTurn(threadId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: () => interruptSessionTurn(threadId()),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: sessionControlKey(threadId()),
      })
    },
  }))
}

/**
 * The harness command + skill catalog for the session. It changes when the
 * host re-announces (new skill files, mode switch), which is rare, so it is
 * cached for a minute and refetched when the composer mounts.
 */
export function useSessionCommands(
  threadId: Accessor<string>,
  enabled: Accessor<boolean> = () => true
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: () => sessionCommandsKey(threadId()),
    url: () => `${sessionPath(threadId())}/commands`,
    schema: CommandCatalogSchema,
    enabled: () => Boolean(threadId()) && enabled(),
    staleTime: 60_000,
    retry: 1,
  })
  const catalog = createMemo<CommandCatalog | undefined>(() => {
    void query.dataUpdatedAt
    const uid = user()?.uid
    const id = threadId()
    if (!uid || !id) return undefined
    return queryClient.getQueryData<CommandCatalog>([
      ...sessionCommandsKey(id),
      uid,
    ])
  })
  return { query, catalog }
}

export function useAnswerSessionPrompt(threadId: Accessor<string>) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (params: { promptId: string; value: string }) =>
      answerSessionPrompt(threadId(), params.promptId, params.value),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: sessionControlKey(threadId()),
      })
    },
  }))
}

/** Linked devices for the account with their live sessions. */
export function useHosts(enabled: Accessor<boolean> = () => true) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: HOSTS_QUERY_KEY,
    url: "/api/v5/hosts",
    schema: HostListSchema,
    transform: (data) => data.hosts,
    enabled,
    refetchInterval: HOSTS_POLL_MS,
    staleTime: 10_000,
  })
  const hosts = createMemo<Host[] | undefined>(() => {
    void query.dataUpdatedAt
    const uid = user()?.uid
    if (!uid) return undefined
    return queryClient.getQueryData<Host[]>([HOSTS_QUERY_KEY, uid])
  })
  return { query, hosts }
}

/** True when the thread's input should drive a harness instead of Ditto chat. */
export function isRemoteControlled(control: SessionControl | undefined) {
  return (
    control?.placement.kind === "local" || control?.placement.kind === "cloud"
  )
}
