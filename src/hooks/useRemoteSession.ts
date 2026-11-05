import type { User } from "firebase/auth"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  flush,
} from "solid-js"
import {
  answerRemoteSessionPrompt,
  getRemoteSessionCommands,
  getRemoteSessionControl,
  grantRemoteSessionControl,
  interruptRemoteSessionTurn,
  listRemoteSessionGrants,
  noRemoteSessionCapabilities,
  normalizeTrustedSessionText,
  type RemoteSessionControl,
  type RemoteSessionTarget,
  revokeRemoteSessionControl,
  sameRemoteSessionTarget,
  submitRemoteSessionTurn,
  validTrustedSessionText,
} from "@/api/remoteSessionAccess"
import { type SubmitTurnParams } from "@/api/sessionControl"
import { useAuth } from "@/hooks/useAuth"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { getErrorCode } from "@/types/errors"

export interface RemoteSessionScope extends RemoteSessionTarget {
  readonly user: User
  readonly accountVersion: number
  readonly generation: number
}

export function remoteSessionScopeKey(kind: string, scope: RemoteSessionScope) {
  return [
    kind,
    "scoped",
    scope.user.uid,
    scope.accountVersion,
    scope.graphKgId,
    scope.threadId,
    scope.controlId,
    remoteScopeRuntime,
  ] as const
}

type OwnerAction =
  | { kind: "answer"; promptId: string; value: string }
  | { kind: "grant" | "revoke"; granteeUid: string }

/**
 * The backend's definitive "this session ended, or is not yours to reach"
 * answer (404 `session_not_found`). Polling it again cannot change it, so the
 * hook stops; "Check access" can still ask once by hand (DITTO-1222).
 */
export function isRemoteSessionGone(error: unknown): boolean {
  return getErrorCode(error) === "session_not_found"
}

// Persisted capability snapshots must never authorize a newly opened app.
const remoteScopeRuntime = crypto.randomUUID()
let remoteScopeGeneration = 0

/** Every request owns the account, workspace, thread and generation it began in. */
export function useRemoteSession(target: Accessor<RemoteSessionTarget | null>) {
  const { user, accountScopedStateVersion } = useAuth()
  const queryClient = useQueryClient()
  const scope = createMemo<RemoteSessionScope | null>(
    () => {
      const principal = user()
      const value = target()
      const accountVersion = accountScopedStateVersion()
      return principal && value
        ? {
            ...value,
            user: principal,
            accountVersion,
            generation: ++remoteScopeGeneration,
          }
        : null
    },
    {
      equals: (a, b) =>
        a === b ||
        (!!a &&
          !!b &&
          a.user.uid === b.user.uid &&
          a.accountVersion === b.accountVersion &&
          sameRemoteSessionTarget(a, b)),
    }
  )
  const isCurrent = (captured: RemoteSessionScope) => scope() === captured
  const [accessOpen, setAccessOpen] = createSignal(false)
  const [deniedScope, setDeniedScope] = createSignal<RemoteSessionScope | null>(
    null
  )
  let denialRevision = 0
  createEffect(scope, () => {
    setAccessOpen(false)
  })

  const query = useQuery(() => {
    const captured = scope()
    return {
      queryKey: captured
        ? [
            ...remoteSessionScopeKey("sessionControl", captured),
            captured.generation,
          ]
        : ["sessionControl", "unresolved"],
      enabled: !!captured,
      queryFn: async ({ signal }) => {
        if (!captured) throw new Error("Remote session is unavailable")
        const observedDenial = denialRevision
        let control: RemoteSessionControl
        try {
          control = await getRemoteSessionControl(
            captured,
            captured.user,
            signal
          )
        } catch (error) {
          // A gone session is a stale row in the session directory: refresh
          // the list so it can drop out instead of offering a dead target.
          if (isRemoteSessionGone(error) && isCurrent(captured))
            void queryClient.invalidateQueries({
              queryKey: ["remoteSessionDirectory"],
            })
          throw error
        }
        // A GET begun before a rejected send cannot restore its old permission.
        if (isCurrent(captured) && observedDenial === denialRevision)
          setDeniedScope(null)
        return { generation: captured.generation, control }
      },
      refetchInterval: (q: { state: { error: unknown } }) =>
        isRemoteSessionGone(q.state.error) ? false : 15_000,
      staleTime: 5_000,
      retry: (failureCount: number, error: unknown) =>
        !isRemoteSessionGone(error) && failureCount < 1,
    }
  })
  const control = createMemo<RemoteSessionControl | undefined>(() => {
    const current = scope()
    const result = untrackedQueryData(query)
    if (!current || query.isError || result?.generation !== current.generation)
      return undefined
    return deniedScope() === current
      ? {
          ...result.control,
          capabilities: { ...noRemoteSessionCapabilities },
        }
      : result.control
  })
  const commandsQuery = useQuery(() => {
    const captured = scope()
    return {
      queryKey: captured
        ? [
            ...remoteSessionScopeKey("sessionCommands", captured),
            captured.generation,
          ]
        : ["sessionCommands", "unresolved"],
      enabled: !!captured && control()?.capabilities.canRunCommands === true,
      queryFn: async ({ signal }) => {
        if (!captured) throw new Error("Remote session is unavailable")
        return {
          generation: captured.generation,
          catalog: await getRemoteSessionCommands(
            captured,
            captured.user,
            signal
          ),
        }
      },
      staleTime: 60_000,
      retry: 1,
    }
  })
  const catalog = createMemo(() => {
    const current = scope()
    const data = untrackedQueryData(commandsQuery)
    return current &&
      data?.generation === current.generation &&
      control()?.capabilities.canRunCommands
      ? data.catalog
      : undefined
  })
  const grantsQuery = useQuery(() => {
    const captured = scope()
    return {
      queryKey: captured
        ? [
            ...remoteSessionScopeKey("sessionAccess", captured),
            captured.generation,
          ]
        : ["sessionAccess", "unresolved"],
      enabled:
        !!captured &&
        accessOpen() &&
        control()?.capabilities.canManageAccess === true,
      queryFn: async ({ signal }) => {
        if (!captured) throw new Error("Remote session is unavailable")
        return {
          generation: captured.generation,
          grants: await listRemoteSessionGrants(
            captured,
            captured.user,
            signal
          ),
        }
      },
      staleTime: 0,
      retry: 1,
    }
  })
  const grants = createMemo(() => {
    const current = scope()
    const data = untrackedQueryData(grantsQuery)
    return current &&
      data?.generation === current.generation &&
      control()?.capabilities.canManageAccess
      ? data.grants
      : []
  })

  const requireScope = () => {
    const captured = scope()
    if (!captured) throw new Error("Remote session is unavailable")
    return captured
  }
  const invalidate = (captured: RemoteSessionScope) => {
    for (const kind of ["sessionControl", "sessionAccess"])
      void queryClient.invalidateQueries({
        queryKey: remoteSessionScopeKey(kind, captured),
        refetchType: isCurrent(captured) ? "active" : "none",
      })
  }
  const onDenied = (error: unknown, captured: RemoteSessionScope) => {
    if (
      getErrorCode(error) === "session_prompt_denied" &&
      isCurrent(captured)
    ) {
      denialRevision++
      setDeniedScope(captured)
    }
  }
  // Remote writes are plain fenced async calls, not `useMutation`. A Solid 2
  // mutation runs as a transition action, and while it is in flight a scope
  // change (account, graph, thread) is entangled with it: the previous
  // session's scope and permissions would stay committed on screen until the
  // old send settled. Every write instead owns the scope it began in, and the
  // current scope switches immediately.
  type Flight = {
    scope: RemoteSessionScope
    kind: "submit" | "interrupt" | "answer" | "access"
  }
  const [flights, setFlights] = createSignal<readonly Flight[]>([])
  const runWrite = async <T>(
    captured: RemoteSessionScope,
    kind: Flight["kind"],
    write: () => Promise<T>
  ): Promise<T> => {
    const flight: Flight = { scope: captured, kind }
    setFlights((list) => [...list, flight])
    try {
      return await write()
    } catch (error) {
      onDenied(error, captured)
      throw error
    } finally {
      setFlights((list) => list.filter((entry) => entry !== flight))
      // Callers re-check scope and permission right after this settles; make
      // a denial latch and the cleared flight visible to those reads.
      flush()
      invalidate(captured)
    }
  }
  const submitTurn = (captured: RemoteSessionScope, params: SubmitTurnParams) =>
    runWrite(captured, "submit", async () => {
      const current = control()
      const capability = current?.capabilities
      if (!isCurrent(captured) || !capability?.canPrompt)
        throw new Error("You do not have permission to prompt this session")
      if (!capability.canRunCommands && params.kind === "command")
        throw new Error("Commands are available only to the session owner")
      const mode = params.deliveryMode
      if (mode && params.kind === "command")
        throw new Error("Delivery modes are available only for prompts")
      if (mode === "queue" && !capability.promptDelivery?.queue)
        throw new Error("Queue is unavailable for this session")
      if (
        mode === "steer" &&
        (current?.permissionReason !== "owner" ||
          current.harness !== "claude-code" ||
          current.mode !== "tui" ||
          !capability.promptDelivery?.steer)
      )
        throw new Error("Send now is unavailable for this session")
      const delegated = control()?.permissionReason === "granted"
      if (delegated && !validTrustedSessionText(params.text))
        throw new Error("This session does not support that terminal input")
      return submitRemoteSessionTurn(
        captured,
        delegated
          ? { ...params, text: normalizeTrustedSessionText(params.text) }
          : params,
        captured.user
      )
    })
  const ownerAction = (captured: RemoteSessionScope, action: OwnerAction) =>
    runWrite(
      captured,
      action.kind === "answer" ? "answer" : "access",
      async (): Promise<void> => {
        const c = control()?.capabilities
        const allowed =
          action.kind === "answer" ? c?.canAnswerPrompts : c?.canManageAccess
        if (!isCurrent(captured) || !allowed)
          throw new Error("You do not have permission for this session action")
        switch (action.kind) {
          case "answer":
            return answerRemoteSessionPrompt(
              captured,
              action.promptId,
              action.value,
              captured.user
            )
          case "grant":
            return grantRemoteSessionControl(
              captured,
              action.granteeUid,
              captured.user
            )
          case "revoke":
            return revokeRemoteSessionControl(
              captured,
              action.granteeUid,
              captured.user
            )
        }
      }
    )
  const pendingKind = (kind: Flight["kind"]) => {
    const generation = scope()?.generation
    return flights().some(
      (entry) => entry.scope.generation === generation && entry.kind === kind
    )
  }
  const interruptTurn = (captured: RemoteSessionScope) =>
    runWrite(captured, "interrupt", async () => {
      const capability = control()?.capabilities
      if (
        !isCurrent(captured) ||
        !capability?.canInterrupt ||
        capability.promptDelivery?.interrupt === false
      )
        throw new Error("You do not have permission for this session action")
      return interruptRemoteSessionTurn(captured, captured.user)
    })
  const checkConnection = async () => {
    const captured = requireScope()
    const key = [
      ...remoteSessionScopeKey("sessionControl", captured),
      captured.generation,
    ]
    // If the cache disappears after a newer poll, the older GET cannot safely
    // establish connectivity. Retry once instead of returning stale state.
    for (let attempt = 0; attempt < 2; attempt++) {
      await queryClient.cancelQueries({ queryKey: key, exact: true })
      if (!isCurrent(captured)) return undefined
      const observedDenial = denialRevision
      const observedQuery = queryClient
        .getQueryCache()
        .find({ queryKey: key, exact: true })
      const observedUpdates =
        queryClient.getQueryState(key)?.dataUpdateCount ?? 0
      let cacheRemoved = false
      const stopWatchingCache = queryClient
        .getQueryCache()
        .subscribe((event) => {
          if (
            event.type === "removed" &&
            event.query.queryKey.length === key.length &&
            event.query.queryKey.every((part: unknown, index: number) =>
              Object.is(part, key[index])
            )
          )
            cacheRemoved = true
        })
      let fresh: RemoteSessionControl
      try {
        fresh = await getRemoteSessionControl(captured, captured.user)
        await queryClient.cancelQueries({ queryKey: key, exact: true })
      } catch (error) {
        if (isRemoteSessionGone(error) && isCurrent(captured))
          void queryClient.invalidateQueries({
            queryKey: ["remoteSessionDirectory"],
          })
        throw error
      } finally {
        stopWatchingCache()
      }
      if (!isCurrent(captured)) return undefined
      if (
        cacheRemoved ||
        queryClient.getQueryCache().find({ queryKey: key, exact: true }) !==
          observedQuery ||
        (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) !==
          observedUpdates
      ) {
        // A later-started poll already settled. Prefer it to the older GET.
        const cached = queryClient.getQueryData<{
          generation: number
          control: RemoteSessionControl
        }>(key)?.control
        if (cached) return cached
        continue
      }
      if (observedDenial === denialRevision) setDeniedScope(null)
      queryClient.setQueryData(key, {
        generation: captured.generation,
        control: fresh,
      })
      return fresh
    }
    return undefined
  }
  return {
    scope,
    isCurrent,
    query,
    control,
    /** The current session ended or is no longer reachable; polling stopped. */
    gone: () => !!scope() && query.isError && isRemoteSessionGone(query.error),
    catalog,
    grantsQuery,
    grants,
    accessOpen,
    setAccessOpen,
    submitting: () => pendingKind("submit"),
    interrupting: () => pendingKind("interrupt"),
    answering: () => pendingKind("answer"),
    pending: () => {
      const generation = scope()?.generation
      return flights().some((entry) => entry.scope.generation === generation)
    },
    submit: (params: SubmitTurnParams) => submitTurn(requireScope(), params),
    interrupt: () => interruptTurn(requireScope()),
    answer: (promptId: string, value: string) =>
      ownerAction(requireScope(), { kind: "answer", promptId, value }),
    grant: (granteeUid: string) =>
      ownerAction(requireScope(), { kind: "grant", granteeUid }),
    revoke: (granteeUid: string) =>
      ownerAction(requireScope(), { kind: "revoke", granteeUid }),
    refetch: () => query.refetch(),
    checkConnection,
  }
}

export type RemoteSessionController = ReturnType<typeof useRemoteSession>
