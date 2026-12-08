import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  deep,
  snapshot,
  untrack,
} from "solid-js"
import {
  buildAllComputerActionsUrl,
  buildComputerActionsUrl,
  buildComputerGrantsUrl,
  buildComputersListUrl,
  type Computer,
  type ComputerActionRecord,
  ComputerActionsListSchema,
  type ComputerGrant,
  ComputerGrantsListSchema,
  type ComputersList,
  ComputersListSchema,
  createComputerGrant,
  fetchAllComputerActions,
  revokeComputerGrant,
  selectChatComputer,
  setPrimaryComputer,
  stopAllComputers,
} from "@/api/computers"
import { revokeHost, updateHostSettings } from "@/api/sessionControl"
import { queryData } from "@/lib/queryData"
import { untrackedSettled } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const COMPUTERS_QUERY_KEY = "computers"

/**
 * Poll presence every 15 s while a computer picker is mounted (well inside the
 * 30 s sleep/wake acceptance target); `host.presence` WebSocket events also
 * invalidate this key immediately.
 */
export const COMPUTERS_POLL_MS = 15_000

export function computersQueryKey(threadId: string, kgId: string) {
  return [COMPUTERS_QUERY_KEY, threadId || "main", kgId || ""] as const
}

/**
 * Unified list of the chat's cloud computer plus the account's enrolled Macs,
 * along with the server-persisted per-chat selection (`selectedComputerId`).
 *
 * Uses `queryData(query)` so cold loads never suspend outer boundaries and
 * stale data stays visible during background presence refreshes.
 */
export function useComputers(
  threadId: Accessor<string | null | undefined>,
  kgId: Accessor<string | null | undefined> = () => "",
  enabled: Accessor<boolean> = () => true
) {
  const normalizedThread = createMemo(() => threadId()?.trim() || "main")
  const normalizedKg = createMemo(() => kgId()?.trim() || "")

  const query = useDittoQuery({
    queryKey: () => computersQueryKey(normalizedThread(), normalizedKg()),
    url: () =>
      buildComputersListUrl({
        threadId: normalizedThread(),
        kgId: normalizedKg(),
      }),
    schema: ComputersListSchema,
    enabled,
    refetchInterval: COMPUTERS_POLL_MS,
    staleTime: 5_000,
    retry: 1,
  })

  const data = createMemo<ComputersList | undefined>(() => queryData(query))
  const computers = createMemo<Computer[]>(() => data()?.computers ?? [])
  const selectedComputerId = createMemo<string | undefined>(
    () => data()?.selectedComputerId
  )
  const primaryComputerId = createMemo<string | undefined>(
    () => data()?.primaryComputerId ?? data()?.defaultComputerId
  )
  const defaultComputerId = createMemo<string | undefined>(
    () => data()?.defaultComputerId
  )
  const selectedComputer = createMemo<Computer | undefined>(() => {
    const id = selectedComputerId()
    const list = computers()
    if (!list.length) return undefined
    if (id) {
      const exact = list.find((item) => item.id === id)
      if (exact) return exact
    }
    return list.find((item) => item.kind === "cloud") ?? list[0]
  })

  return {
    query,
    data,
    computers,
    selectedComputerId,
    primaryComputerId,
    defaultComputerId,
    selectedComputer,
  }
}

export function useSelectChatComputer(
  threadId: Accessor<string | null | undefined>,
  kgId: Accessor<string | null | undefined> = () => ""
) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (computerId: string) =>
      selectChatComputer({
        threadId: threadId()?.trim() || "main",
        kgId: kgId()?.trim() || "",
        computerId,
      }),
    onSuccess: async (response) => {
      // Patch cached lists immediately with the server-confirmed selection so
      // a slow or failing background refetch never snaps the picker back to
      // the previous computer.
      queryClient.setQueriesData<ComputersList>(
        {
          queryKey: computersQueryKey(
            response.threadId.trim() || "main",
            response.kgId.trim()
          ),
        },
        (prev) => {
          if (!prev) return prev
          const defaultComputerId =
            response.defaultComputerId || prev.defaultComputerId
          const rawPrimary =
            response.primaryComputerId ??
            prev.primaryComputerId ??
            defaultComputerId
          const nextPrimary = rawPrimary.startsWith("cloud:")
            ? defaultComputerId
            : rawPrimary
          return {
            ...prev,
            selectedComputerId: response.selectedComputerId,
            primaryComputerId: nextPrimary,
            defaultComputerId,
            computers: prev.computers.map((item) => ({
              ...item,
              selected: item.id === response.selectedComputerId,
              isPrimary: item.id === nextPrimary,
            })),
          }
        }
      )
      await queryClient.invalidateQueries({
        queryKey: [COMPUTERS_QUERY_KEY],
      })
    },
  }))
}

export function useSetPrimaryComputer() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (computerId: string) => setPrimaryComputer(computerId),
    onSuccess: async (response) => {
      queryClient.setQueriesData<ComputersList>(
        { queryKey: [COMPUTERS_QUERY_KEY] },
        (prev) => {
          if (!prev) return prev
          const nextPrimary = response.primaryComputerId.startsWith("cloud:")
            ? prev.defaultComputerId
            : response.primaryComputerId
          return {
            ...prev,
            primaryComputerId: nextPrimary,
            computers: prev.computers.map((item) => ({
              ...item,
              isPrimary: item.id === nextPrimary,
            })),
          }
        }
      )
      await queryClient.invalidateQueries({
        queryKey: [COMPUTERS_QUERY_KEY],
      })
    },
  }))
}

export function useStopAllComputers(
  threadId: Accessor<string | null | undefined>,
  kgId: Accessor<string | null | undefined> = () => ""
) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: () =>
      stopAllComputers({
        threadId: threadId()?.trim() || "main",
        kgId: kgId()?.trim() || "",
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [COMPUTERS_QUERY_KEY] }),
        queryClient.invalidateQueries({ queryKey: ["computerGrants"] }),
        queryClient.invalidateQueries({ queryKey: ["computerActions"] }),
        queryClient.invalidateQueries({ queryKey: ["localComputersHosts"] }),
        queryClient.invalidateQueries({ queryKey: ["hosts"] }),
      ])
    },
  }))
}

export function useUpdateLocalComputer() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (params: {
      hostId: string
      displayName?: string
      computerEnabled?: boolean
      strictApprovalMode?: boolean
      auditScreenshotsEnabled?: boolean
    }) =>
      updateHostSettings(params.hostId, {
        displayName: params.displayName,
        computerEnabled: params.computerEnabled,
        strictApprovalMode: params.strictApprovalMode,
        auditScreenshotsEnabled: params.auditScreenshotsEnabled,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [COMPUTERS_QUERY_KEY] }),
        queryClient.invalidateQueries({ queryKey: ["computerGrants"] }),
        queryClient.invalidateQueries({ queryKey: ["computerActions"] }),
        queryClient.invalidateQueries({ queryKey: ["localComputersHosts"] }),
        queryClient.invalidateQueries({ queryKey: ["hosts"] }),
      ])
    },
  }))
}

export function useRevokeLocalComputer() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (params: { hostId: string; reason?: string }) =>
      revokeHost(params.hostId, params.reason),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [COMPUTERS_QUERY_KEY] }),
        queryClient.invalidateQueries({ queryKey: ["computerGrants"] }),
        queryClient.invalidateQueries({ queryKey: ["computerActions"] }),
        queryClient.invalidateQueries({ queryKey: ["localComputersHosts"] }),
        queryClient.invalidateQueries({ queryKey: ["hosts"] }),
      ])
    },
  }))
}

export function useComputerGrants(
  computerId: Accessor<string | null | undefined>,
  enabled: Accessor<boolean> = () => true
) {
  const query = useDittoQuery({
    queryKey: () => ["computerGrants", computerId() ?? ""] as const,
    url: () => buildComputerGrantsUrl(computerId() ?? ""),
    schema: ComputerGrantsListSchema,
    enabled: () => Boolean(computerId()?.trim()) && enabled(),
    staleTime: 5_000,
    retry: 1,
  })
  const grants = createMemo<ComputerGrant[]>(
    () => queryData(query)?.grants ?? []
  )
  return { query, grants }
}

export function useCreateComputerGrant(
  computerId: Accessor<string | null | undefined>
) {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (params: {
      maxActionClass: "observe" | "act"
      appName?: string
      appBundleId?: string
      origin?: string
      durationMinutes: number
    }) => createComputerGrant(computerId() ?? "", params),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["computerGrants"] }),
        queryClient.invalidateQueries({ queryKey: ["computerActions"] }),
        queryClient.invalidateQueries({ queryKey: [COMPUTERS_QUERY_KEY] }),
      ])
    },
  }))
}

export function useRevokeComputerGrant() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: (grantId: string) => revokeComputerGrant(grantId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["computerGrants"] }),
        queryClient.invalidateQueries({ queryKey: ["computerActions"] }),
        queryClient.invalidateQueries({ queryKey: [COMPUTERS_QUERY_KEY] }),
      ])
    },
  }))
}

export function useComputerActions(
  computerId: Accessor<string | null | undefined>,
  enabled: Accessor<boolean> = () => true
) {
  const query = useDittoQuery({
    queryKey: () => ["computerActions", computerId() ?? ""] as const,
    url: () => buildComputerActionsUrl(computerId() ?? "", { limit: 50 }),
    schema: ComputerActionsListSchema,
    enabled: () => Boolean(computerId()?.trim()) && enabled(),
    staleTime: COMPUTERS_POLL_MS,
    retry: 1,
  })
  const actions = createMemo<ComputerActionRecord[]>(
    () => queryData(query)?.actions ?? []
  )
  return { query, actions }
}

interface RetainedChatActionsState {
  thread: string
  actions: ComputerActionRecord[]
  nextBefore: string | undefined
  hasLoadedOlder: boolean
}

function mergeComputerActions(
  ...groups: ReadonlyArray<readonly ComputerActionRecord[]>
): ComputerActionRecord[] {
  const seen = new Set<string>()
  const merged: ComputerActionRecord[] = []
  for (const group of groups) {
    for (const item of group) {
      if (!seen.has(item.id)) {
        seen.add(item.id)
        merged.push(item)
      }
    }
  }
  return merged
}

/**
 * Unified cross-computer task Activity for one thread (`GET /api/v5/computers/actions`).
 * Returns steps across both Cloud computer and local Macs with each entry's
 * computer name and kind (DITTO-3261).
 */
export function useChatComputerActions(
  threadId: Accessor<string | null | undefined>,
  enabled: Accessor<boolean> = () => true
) {
  const normalizedThread = createMemo(() => threadId()?.trim() || "main")
  const [olderState, setOlderState] = createSignal<RetainedChatActionsState>({
    thread: "",
    actions: [],
    nextBefore: undefined,
    hasLoadedOlder: false,
  })
  const [loadingOlder, setLoadingOlder] = createSignal(false)
  let loadGeneration = 0
  let prevThread: string | undefined

  const query = useDittoQuery({
    queryKey: () => ["computerActions", "thread", normalizedThread()] as const,
    url: () =>
      buildAllComputerActionsUrl({
        threadId: normalizedThread(),
        limit: 30,
      }),
    schema: ComputerActionsListSchema,
    enabled,
    staleTime: COMPUTERS_POLL_MS,
    retry: 1,
  })

  // One keyed effect handles both thread-scope resets and retaining detached
  // first-page snapshots after older pages have been loaded, avoiding both
  // multi-effect ordering races and live Solid Query proxy storage.
  createEffect(
    () => {
      const thread = normalizedThread()
      const data = queryData(query)
      const firstPage = data ? snapshot(deep(data.actions)) : undefined
      return { thread, firstPage }
    },
    ({ thread, firstPage }) => {
      if (prevThread !== thread) {
        prevThread = thread
        loadGeneration += 1
        setLoadingOlder(false)
        setOlderState({
          thread,
          actions: [],
          nextBefore: undefined,
          hasLoadedOlder: false,
        })
        return
      }
      if (!firstPage || firstPage.length === 0) return
      setOlderState((prev) => {
        if (!prev.hasLoadedOlder || prev.thread !== thread) return prev
        return {
          ...prev,
          actions: mergeComputerActions(firstPage, prev.actions),
        }
      })
    }
  )

  const actions = createMemo<ComputerActionRecord[]>(() => {
    const firstPage = queryData(query)?.actions ?? []
    const state = olderState()
    if (state.thread !== normalizedThread() || state.actions.length === 0) {
      return firstPage
    }
    return mergeComputerActions(firstPage, state.actions)
  })

  const nextBefore = createMemo<string | undefined>(() => {
    const state = olderState()
    if (state.thread === normalizedThread() && state.hasLoadedOlder) {
      return state.nextBefore
    }
    return queryData(query)?.nextBefore
  })

  const loadOlder = async () => {
    const cursor = untrackedSettled(nextBefore)
    if (!cursor || untrack(loadingOlder)) return
    const gen = loadGeneration
    const currentThread = untrack(normalizedThread)
    const firstPageBeforeLoad = snapshot(
      untrackedSettled(() => queryData(query)?.actions) ?? []
    )
    setLoadingOlder(true)
    try {
      const page = await fetchAllComputerActions({
        threadId: currentThread,
        before: cursor,
        limit: 30,
      })
      if (gen !== loadGeneration) return
      const latestFirstPage = snapshot(
        untrackedSettled(() => queryData(query)?.actions) ?? []
      )
      setOlderState((prev) => {
        const prior = prev.thread === currentThread ? prev.actions : []
        return {
          thread: currentThread,
          actions: mergeComputerActions(
            latestFirstPage,
            firstPageBeforeLoad,
            prior,
            page.actions
          ),
          nextBefore: page.nextBefore,
          hasLoadedOlder: true,
        }
      })
    } finally {
      if (gen === loadGeneration) {
        setLoadingOlder(false)
      }
    }
  }

  return { query, actions, nextBefore, loadingOlder, loadOlder }
}
