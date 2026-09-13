import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  answerSessionPrompt,
  getSessionCommands,
  getSessionControl,
  interruptSessionTurn,
  listHosts,
  type SessionControl,
  submitSessionTurn,
  type SubmitTurnParams,
} from "@/api/sessionControl"

export const SESSION_CONTROL_QUERY_KEY = "sessionControl"
export const SESSION_COMMANDS_QUERY_KEY = "sessionCommands"
export const HOSTS_QUERY_KEY = "hosts"

/** Presence and turn state change on the host's schedule; poll while open. */
export const SESSION_CONTROL_POLL_MS = 15_000
export const HOSTS_POLL_MS = 30_000

export function sessionControlKey(threadId: string) {
  return [SESSION_CONTROL_QUERY_KEY, threadId] as const
}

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
  return useQuery(() => ({
    queryKey: sessionControlKey(threadId() ?? ""),
    queryFn: () => getSessionControl(threadId() ?? ""),
    enabled: Boolean(threadId()) && enabled(),
    refetchInterval: SESSION_CONTROL_POLL_MS,
    staleTime: 5_000,
    retry: 1,
  }))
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

export function sessionCommandsKey(threadId: string) {
  return [SESSION_COMMANDS_QUERY_KEY, threadId] as const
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
  return useQuery(() => ({
    queryKey: sessionCommandsKey(threadId()),
    queryFn: () => getSessionCommands(threadId()),
    enabled: Boolean(threadId()) && enabled(),
    staleTime: 60_000,
    retry: 1,
  }))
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

export function useHosts(enabled: Accessor<boolean> = () => true) {
  return useQuery(() => ({
    queryKey: [HOSTS_QUERY_KEY],
    queryFn: listHosts,
    enabled: enabled(),
    refetchInterval: HOSTS_POLL_MS,
    staleTime: 10_000,
  }))
}

/** True when the thread's input should drive a harness instead of Ditto chat. */
export function isRemoteControlled(control: SessionControl | undefined) {
  return (
    control?.placement.kind === "local" || control?.placement.kind === "cloud"
  )
}
