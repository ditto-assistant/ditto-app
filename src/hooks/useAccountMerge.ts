import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import { type Accessor, createEffect } from "solid-js"
import {
  ACCOUNT_MERGE_PATH,
  AccountMergeDeclinesSchema,
  type AccountMergeRequest,
  AccountMergeRequestsSchema,
  approveAccountMerge,
  cancelAccountMerge,
  createAccountMerge,
  declineAllAccountMerges,
  type MergePlan,
  previewAccountMerge,
  retryAccountMerge,
  undoAccountMergeDecline,
} from "@/api/accountMerge"
import {
  type AccessibleKnowledgeGraph,
  AccessibleKnowledgeGraphsResponseSchema,
} from "@/api/accessibleKnowledgeGraphs"
import { chatSocketConnected } from "@/api/chatSocket"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { type MergeRunOutcome, runAccountMerge } from "@/lib/accountMerge"
import {
  ConfirmCancelledError,
  withConfirmationResult,
} from "@/lib/confirmIdentity"
import { notifyError, toUserFacingError } from "@/lib/errors"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { Result } from "@/types/common"
import { getErrorCode, getErrorStatus } from "@/types/errors"

export const ACCOUNT_MERGE_REQUESTS_KEY = "accountMergeRequests"
export const ACCOUNT_MERGE_DECLINES_KEY = "accountMergeDeclines"
const PREVIEW_KEY = "accountMergePreview"
const TARGET_SPACES_KEY = "accountMergeTargetSpaces"
const WHERE = "Settings › Account › Merge accounts"

const FETCH_NETWORK_PATTERN =
  /failed to fetch|networkerror|load failed|network request failed/i

/**
 * True once a merge has moved data into the target account (or completed),
 * meaning target-account caches (Spaces, memories, credits, files) must be
 * refreshed. Excludes pre-move stages such as "" or "requested".
 */
export function isPostMoveMergeState(status: string, stage: string): boolean {
  return (
    status === "completed" ||
    stage === "data_moved" ||
    stage === "files_copied" ||
    stage === "deletion_requested"
  )
}

/**
 * True when a merge request dropped at the network/proxy layer or timed out at
 * a gateway (502/504 without a backend error code) while the browser still
 * reports an online connection, leaving the outcome unconfirmed.
 */
export function isMergeConnectionInterrupted(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return false
  }
  if (getErrorCode(error)) {
    return false
  }
  const status = getErrorStatus(error)
  if (status !== undefined) {
    return status === 502 || status === 504
  }
  return error instanceof Error && FETCH_NETWORK_PATTERN.test(error.message)
}

// Tracks last observed "${status}:${stage}" per "${uid}:${requestId}" across
// mounts and components so polling / reconnect catch-up invalidates all target
// caches when an in-flight merge transitions to a post-move or completed state,
// without refetching everything when viewing pre-existing merge history.
const seenMergeRequestStates = new Map<string, string>()

export function recordAccountMergeRequestState(
  uid: string,
  request: Pick<AccountMergeRequest, "id" | "status" | "stage">
) {
  if (!uid || !request.id) return
  seenMergeRequestStates.set(
    `${uid}:${request.id}`,
    `${request.status}:${request.stage}`
  )
}

export function reconcileAccountMergeRequests(
  uid: string,
  requests: readonly AccountMergeRequest[],
  queryClient: ReturnType<typeof useQueryClient>
): boolean {
  const prefix = `${uid}:`
  const activeKeys = new Set<string>()
  let shouldInvalidateAll = false
  for (const req of requests) {
    const entryKey = `${prefix}${req.id}`
    activeKeys.add(entryKey)
    const nextState = `${req.status}:${req.stage}`
    const prev = seenMergeRequestStates.get(entryKey)
    if (
      prev !== undefined &&
      prev !== nextState &&
      isPostMoveMergeState(req.status, req.stage)
    ) {
      shouldInvalidateAll = true
    }
    seenMergeRequestStates.set(entryKey, nextState)
  }
  for (const key of seenMergeRequestStates.keys()) {
    if (key.startsWith(prefix) && !activeKeys.has(key)) {
      seenMergeRequestStates.delete(key)
    }
  }
  if (shouldInvalidateAll) {
    void invalidateAfterAccountMerge(queryClient)
  }
  return shouldInvalidateAll
}

export function clearSeenMergeRequestStatesForTest() {
  seenMergeRequestStates.clear()
}

function unwrap<T>(result: Result<T>): T {
  if (result.err) throw result.err
  return result.ok as T
}

/** One side of a merge: who it is and the sign-in that acts for it. */
export interface MergeSide {
  uid: string
  user: User
}

/** Live and recent merge requests this account is part of. */
export function useAccountMergeRequests(options?: {
  enabled?: boolean | Accessor<boolean>
}) {
  const auth = useAuth()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: ACCOUNT_MERGE_REQUESTS_KEY,
    url: ACCOUNT_MERGE_PATH,
    schema: AccountMergeRequestsSchema,
    enabled: options?.enabled,
    staleTime: 15 * 1000,
    refetchOnWindowFocus: true,
    refetchOnMount: true,
    // Realtime updates arrive over the user's ChatSocket topic
    // ("account_merge.updated"). Keep a lightweight fallback poll while Merge
    // settings are open so incoming approvals and background progress appear
    // without a manual refresh even if a socket frame was missed.
    refetchInterval: (q) => {
      if (q.state.data?.requests.some((r) => r.status === "running")) {
        return 3_000
      }
      return chatSocketConnected() ? 10_000 : 5_000
    },
  })
  createEffect(
    () => [auth.user()?.uid ?? "", queryData(query)?.requests] as const,
    ([uid, list]) => {
      if (!uid || !list) return
      reconcileAccountMergeRequests(uid, list, queryClient)
    }
  )
  return query
}

/**
 * The source account's Spaces, credits, blockers and what will not move,
 * read with the SOURCE's sign-in (which may not be the active account).
 */
export function useAccountMergePreview(source: Accessor<MergeSide | null>) {
  return useQuery(() => {
    const side = source()
    return {
      queryKey: [PREVIEW_KEY, side?.uid ?? ""],
      queryFn: async ({ signal }) =>
        unwrap(await previewAccountMerge(side?.user, signal)),
      enabled: !!side,
      staleTime: 0,
      retry: false,
    }
  })
}

/**
 * Spaces the TARGET owns personally (not its personal Space, not team
 * Spaces): the only Spaces a source Space may merge into besides the
 * target's personal Space. Readable only with the target's sign-in.
 */
export function ownedPersonalSpaces(
  graphs: readonly AccessibleKnowledgeGraph[]
): AccessibleKnowledgeGraph[] {
  return graphs.filter(
    (g) =>
      !g.isMain &&
      g.owned &&
      g.mode === "personal" &&
      !g.companyID &&
      g.appID !== ""
  )
}

export function useMergeTargetSpaces(target: Accessor<MergeSide | null>) {
  return useQuery(() => {
    const side = target()
    return {
      queryKey: [TARGET_SPACES_KEY, side?.uid ?? ""],
      queryFn: async ({ signal }) =>
        ownedPersonalSpaces(
          unwrap(
            await fetchDittoAPI(
              "/api/v5/knowledge-graphs",
              AccessibleKnowledgeGraphsResponseSchema,
              { user: side?.user, signal }
            )
          ).knowledgeGraphs
        ),
      enabled: !!side,
      staleTime: 30 * 1000,
    }
  })
}

/**
 * After data moves, nearly everything the target account shows changed: its
 * Spaces, balance and requests, but also its files, chats and agents, and its
 * memories and topics. Refresh all of it rather than a list of keys that
 * misses one (DITTO-2945: the Files list kept its pre-merge contents).
 * Invalidating marks every query stale; only the ones on screen refetch now.
 */
export async function invalidateAfterAccountMerge(
  queryClient: ReturnType<typeof useQueryClient>
): Promise<void> {
  // Except the preview: it reads as the account that was just merged away,
  // which can no longer sign in, so refetching it only fails.
  await queryClient.invalidateQueries({
    predicate: (query) => query.queryKey[0] !== PREVIEW_KEY,
  })
}

/**
 * Approve an incoming request as the target (the active account). The backend
 * runs prechecks and queues the move in a worker so approval answers quickly
 * without hitting gateway timeouts; a refusal changes nothing.
 */
export function useApproveAccountMerge() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const mutation = useMutation<
    AccountMergeRequest,
    Error,
    { id: string; confirmEmail: string }
  >(() => ({
    mutationFn: async ({ id, confirmEmail }) =>
      unwrap(
        await withConfirmationResult("account:merge", (user, passkeyProof) =>
          approveAccountMerge(user, id, confirmEmail, passkeyProof)
        )
      ),
    onSuccess: async (approved) => {
      recordAccountMergeRequestState(auth.user()?.uid ?? "", approved)
      if (isPostMoveMergeState(approved.status, approved.stage)) {
        await invalidateAfterAccountMerge(queryClient)
        return
      }
      await queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
      })
    },
    onError: (error) => {
      void queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
      })
      if (error instanceof ConfirmCancelledError) return
      if (isMergeConnectionInterrupted(error)) {
        toast.error(t(msg("Connection interrupted")), {
          description: t(
            msg(
              "We couldn't confirm whether the merge started. Check Merge requests before trying again."
            )
          ),
        })
        return
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't merge the accounts")),
        where: WHERE,
        // The approval dialog stays open with its own button to try again.
      })
    },
  }))
  return mutation
}

/** Cancel (or decline) a pending request, from either side. */
export function useCancelAccountMerge() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation<
    unknown,
    Error,
    { id: string; decline: boolean; forGood?: boolean }
  >(() => ({
    mutationFn: async ({ id, forGood }) =>
      unwrap(await cancelAccountMerge(id, { forGood })),
    onSuccess: async (_data, vars) => {
      await queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
      })
      if (vars.forGood) {
        await queryClient.invalidateQueries({
          queryKey: [ACCOUNT_MERGE_DECLINES_KEY],
        })
      }
      toast.success(
        vars.forGood
          ? t(msg("Merge request declined for good"))
          : vars.decline
            ? t(msg("Merge request declined"))
            : t(msg("Merge request cancelled"))
      )
    },
    onError: (error, vars) => {
      void queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
      })
      notifyError(error, t, {
        operation: vars.decline
          ? t(msg("Couldn't decline the merge request"))
          : t(msg("Couldn't cancel the merge request")),
        where: WHERE,
      })
    },
  }))
}

/** Decline every open incoming merge request at once. */
export function useDeclineAllAccountMerges() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation<{ declined: number }, Error, { forGood?: boolean }>(
    () => ({
      mutationFn: async ({ forGood }) =>
        unwrap(await declineAllAccountMerges({ forGood })),
      onSuccess: async (_data, vars) => {
        await queryClient.invalidateQueries({
          queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
        })
        if (vars.forGood) {
          await queryClient.invalidateQueries({
            queryKey: [ACCOUNT_MERGE_DECLINES_KEY],
          })
        }
        toast.success(t(msg("Incoming merge requests declined")))
      },
      onError: (error) => {
        void queryClient.invalidateQueries({
          queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
        })
        notifyError(error, t, {
          operation: t(msg("Couldn't decline incoming merge requests")),
          where: WHERE,
        })
      },
    })
  )
}

/** Accounts this account declined for good, so they can be undone. */
export function useAccountMergeDeclines(options?: {
  enabled?: boolean | Accessor<boolean>
}) {
  return useDittoQuery({
    queryKey: ACCOUNT_MERGE_DECLINES_KEY,
    url: `${ACCOUNT_MERGE_PATH}/declines`,
    schema: AccountMergeDeclinesSchema,
    enabled: options?.enabled,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: true,
    refetchOnMount: true,
  })
}

/** Undo a "decline for good" entry so that account can ask again. */
export function useUndoAccountMergeDecline() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation<unknown, Error, { id: string }>(() => ({
    mutationFn: async ({ id }) => unwrap(await undoAccountMergeDecline(id)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_DECLINES_KEY],
      })
      toast.success(t(msg("Merge sender unblocked")))
    },
    onError: (error) => {
      void queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_DECLINES_KEY],
      })
      notifyError(error, t, {
        operation: t(msg("Couldn't undo that decline")),
        where: WHERE,
      })
    },
  }))
}

export interface RunAccountMergeVars {
  /** The account merged away; creates the request with its sign-in. */
  source: MergeSide
  /** The account that keeps everything, when signed in on this device. */
  target: MergeSide | null
  /** How the request names the target. */
  targetRef:
    | { targetUid: string; targetEmail?: string }
    | { targetEmail: string }
  /** The source account's email as the person typed it. */
  confirmEmail: string
  /** The person ticked that their private chats elsewhere are deleted. */
  confirmDeletesPrivateChats?: boolean
  plan: MergePlan
  /** A request an earlier attempt created whose approval failed. */
  existingRequestId?: string
}

/**
 * The merge as one action: create as the source, then (when the target is
 * signed in here) approve as the target. Resolves with the outcome, failures
 * included, after the failure has been shown; it never moves data on a
 * failed call.
 */
export function useRunAccountMerge() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  return useMutation<MergeRunOutcome, Error, RunAccountMergeVars>(() => ({
    mutationFn: (vars) =>
      runAccountMerge({
        existingRequestId: vars.existingRequestId,
        create: () =>
          withConfirmationResult(
            "account:merge",
            (user, passkeyProof) =>
              createAccountMerge(
                user,
                {
                  ...vars.targetRef,
                  confirmEmail: vars.confirmEmail,
                  confirmDeletesPrivateChats:
                    vars.confirmDeletesPrivateChats ?? false,
                  plan: vars.plan,
                },
                passkeyProof
              ),
            vars.source.user
          ),
        approve: vars.target
          ? (id) =>
              withConfirmationResult(
                "account:merge",
                (user, passkeyProof) =>
                  approveAccountMerge(
                    user,
                    id,
                    vars.confirmEmail,
                    passkeyProof
                  ),
                vars.target!.user
              )
          : null,
      }),
    onSuccess: async (outcome) => {
      if (outcome.ok && outcome.request) {
        recordAccountMergeRequestState(auth.user()?.uid ?? "", outcome.request)
      }
      if (outcome.ok && outcome.outcome === "merged") {
        if (
          outcome.request &&
          isPostMoveMergeState(outcome.request.status, outcome.request.stage)
        ) {
          await invalidateAfterAccountMerge(queryClient)
          return
        }
        await queryClient.invalidateQueries({
          queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
        })
        return
      }
      await queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
      })
      if (!outcome.ok) {
        if (outcome.error instanceof ConfirmCancelledError) return
        if (isMergeConnectionInterrupted(outcome.error)) {
          toast.error(t(msg("Connection interrupted")), {
            description: t(
              msg(
                "We couldn't confirm whether that went through. Check Merge requests before trying again."
              )
            ),
          })
          return
        }
        const statusUnavailable =
          getErrorCode(outcome.error) === "account_merge_status_unavailable"
        notifyError(outcome.error, t, {
          ...(statusUnavailable
            ? {}
            : {
                operation:
                  outcome.phase === "create"
                    ? t(msg("Couldn't start the merge"))
                    : t(msg("Couldn't merge the accounts")),
              }),
          where: WHERE,
        })
      }
    },
    // A request that threw rather than answering (offline, a crash in the
    // client) is reported too.
    onError: (error) => {
      void queryClient.invalidateQueries({
        queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
      })
      if (isMergeConnectionInterrupted(error)) {
        toast.error(t(msg("Connection interrupted")), {
          description: t(
            msg(
              "We couldn't confirm whether that went through. Check Merge requests before trying again."
            )
          ),
        })
        return
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't merge the accounts")),
        where: WHERE,
      })
    },
  }))
}

/** Run a failed merge or finish again (the backend refuses permanent blocks). */
export function useRetryAccountMerge() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const mutation = useMutation<AccountMergeRequest, Error, { id: string }>(
    () => ({
      mutationFn: async ({ id }) =>
        unwrap(
          await withConfirmationResult("account:merge", (user, passkeyProof) =>
            retryAccountMerge(user, id, passkeyProof)
          )
        ),
      onSuccess: async (retried) => {
        recordAccountMergeRequestState(auth.user()?.uid ?? "", retried)
        if (isPostMoveMergeState(retried.status, retried.stage)) {
          await invalidateAfterAccountMerge(queryClient)
          return
        }
        await queryClient.invalidateQueries({
          queryKey: [ACCOUNT_MERGE_REQUESTS_KEY],
        })
      },
      onError: (error, vars) => {
        if (error instanceof ConfirmCancelledError) return
        notifyError(error, t, {
          operation: t(msg("Couldn't restart finishing the merge")),
          where: WHERE,
          // A refusal the same input cannot get past offers no retry.
          onRetry: toUserFacingError(error, t).retryable
            ? () => void mutation.mutate(vars).catch(() => {})
            : undefined,
        })
      },
    })
  )
  return mutation
}
