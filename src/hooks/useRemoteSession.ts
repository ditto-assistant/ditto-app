import type { User } from "firebase/auth"
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createMemo, createSignal } from "solid-js"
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
  | { kind: "interrupt" }
  | { kind: "answer"; promptId: string; value: string }
  | { kind: "grant" | "revoke"; granteeUid: string }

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
    null,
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
  createEffect(() => {
    scope()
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
        const control = await getRemoteSessionControl(
          captured,
          captured.user,
          signal
        )
        // A GET begun before a rejected send cannot restore its old permission.
        if (isCurrent(captured) && observedDenial === denialRevision)
          setDeniedScope(null)
        return { generation: captured.generation, control }
      },
      refetchInterval: 15_000,
      staleTime: 5_000,
      retry: 1,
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
  const submitMutation = useMutation(() => ({
    mutationFn: async (input: {
      scope: RemoteSessionScope
      params: SubmitTurnParams
    }) => {
      const capability = control()?.capabilities
      if (!isCurrent(input.scope) || !capability?.canPrompt)
        throw new Error("You do not have permission to prompt this session")
      if (!capability.canRunCommands && input.params.kind === "command")
        throw new Error("Commands are available only to the session owner")
      const delegated = control()?.permissionReason === "granted"
      if (delegated && !validTrustedSessionText(input.params.text))
        throw new Error("This session does not support that terminal input")
      return submitRemoteSessionTurn(
        input.scope,
        delegated
          ? {
              ...input.params,
              text: normalizeTrustedSessionText(input.params.text),
            }
          : input.params,
        input.scope.user
      )
    },
    onError: (error, input) => onDenied(error, input.scope),
    onSettled: (_data, _error, input) => invalidate(input.scope),
  }))
  const ownerMutation = useMutation(() => ({
    mutationFn: async (input: {
      scope: RemoteSessionScope
      action: OwnerAction
    }) => {
      const { scope: captured, action } = input
      const c = control()?.capabilities
      const allowed =
        action.kind === "interrupt"
          ? c?.canInterrupt
          : action.kind === "answer"
            ? c?.canAnswerPrompts
            : c?.canManageAccess
      if (!isCurrent(captured) || !allowed)
        throw new Error("You do not have permission for this session action")
      switch (action.kind) {
        case "interrupt":
          return interruptRemoteSessionTurn(captured, captured.user)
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
    },
    onError: (error, input) => onDenied(error, input.scope),
    onSettled: (_data, _error, input) => invalidate(input.scope),
  }))
  return {
    scope,
    isCurrent,
    query,
    control,
    catalog,
    grantsQuery,
    grants,
    accessOpen,
    setAccessOpen,
    pending: () =>
      (submitMutation.isPending &&
        submitMutation.variables?.scope.generation === scope()?.generation) ||
      (ownerMutation.isPending &&
        ownerMutation.variables?.scope.generation === scope()?.generation),
    submit: (params: SubmitTurnParams) =>
      submitMutation.mutateAsync({ scope: requireScope(), params }),
    interrupt: () =>
      ownerMutation.mutateAsync({
        scope: requireScope(),
        action: { kind: "interrupt" },
      }),
    answer: (promptId: string, value: string) =>
      ownerMutation.mutateAsync({
        scope: requireScope(),
        action: { kind: "answer", promptId, value },
      }),
    grant: (granteeUid: string) =>
      ownerMutation.mutateAsync({
        scope: requireScope(),
        action: { kind: "grant", granteeUid },
      }),
    revoke: (granteeUid: string) =>
      ownerMutation.mutateAsync({
        scope: requireScope(),
        action: { kind: "revoke", granteeUid },
      }),
    refetch: () => query.refetch(),
  }
}

export type RemoteSessionController = ReturnType<typeof useRemoteSession>
