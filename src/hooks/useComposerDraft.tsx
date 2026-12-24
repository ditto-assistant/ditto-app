import { queryData } from "@/lib/queryData"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  snapshot,
  untrack,
} from "solid-js"
import {
  getSharedAgentForThread,
  isSharedAgentsLoading,
} from "@/api/agentShares"
import {
  type AgentDraft,
  agentDraftPath,
  AgentDraftSchema,
} from "@/api/userDrafts"
import { useAuth } from "@/hooks/useAuth"
import {
  cancelDraftWrites,
  discardDraft,
  type DraftHydration,
  type DraftMeta,
  type DraftRecord,
  type DraftScope,
  draftStorageKey,
  installDraftUnloadFlush,
  pruneDraftsOutsideAccount,
  readLocalDraft,
  reconcileConfirmedConnectorDraft,
  rememberConfirmedConnectorIntent,
  resolveDraftHydration,
  saveDraft,
  setDraftWriteGuard,
} from "@/lib/composerDrafts"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useQueryCacheRevision } from "@/lib/untrackedQueryData"

export interface UseComposerDraftOptions {
  /** Thread/agent id this composer writes for. */
  agentID: Accessor<string>
  /**
   * Workspace for the draft key. `null` omits `?kg=` so the server derives the
   * workspace from the thread — required for connected-chat sessions, whose
   * graph is their connection's, not whatever graph the app has active.
   */
  kgID: Accessor<string | null>
  /**
   * A composer with no server thread to key a draft to (Temporary Chats).
   * Its draft lives in the local mirror only — same store, no network leg.
   * An accessor when one composer moves between both kinds.
   */
  localOnly?: boolean | Accessor<boolean>
  /**
   * Optional local-only fallback owner key when there is no signed-in Ditto
   * user (e.g. a local Google Messages chat before Ditto sign-in). Honored
   * only when `localOnly` is true; server drafts still require a signed-in uid.
   */
  anonymousOwnerID?: Accessor<string | null>
  /** Gate both the fetch and the writes until the surrounding state is ready. */
  enabled?: Accessor<boolean>
}

export interface ComposerDraft {
  scope: Accessor<DraftScope | null>
  scopeKey: Accessor<string>
  /**
   * The draft this composer should show, or undefined while neither a local
   * mirror nor a server answer is available yet. Recomputes when the server
   * copy lands, so a newer draft from another device still arrives — the
   * CALLER decides whether to apply it (it must not clobber newer typing).
   */
  hydration: Accessor<DraftHydration | undefined>
  isLoading: Accessor<boolean>
  /** False when the local mirror could not be written, i.e. text is at risk. */
  isDurable: Accessor<boolean>
  /** Persist: local mirror synchronously, server write debounced. */
  save: (prompt: string, meta?: DraftMeta) => void
  /** Confirmed send or explicit discard: remove the draft everywhere. */
  discard: () => void
  /** Clear only the captured connector intent, even after changing threads. */
  discardSent: (captured: DraftScope, actionId: string) => boolean
  /** Retire only a rejected send's identity, after mirroring its metadata. */
  retireRejected: (captured: DraftScope, actionId: string) => boolean
}

/** Query key for one composer's draft (useDittoQuery appends the uid segment). */
const composerDraftKey = (scope: DraftScope) =>
  [
    "agentDraft",
    scope.accountVersion,
    scope.uid,
    scope.agentID,
    scope.kgID ?? "__thread__",
  ] as const

// Failed mirrors still own the latest explicitly composed input in this app
// session. Query identity scopes it and lets the existing cache/GC own its
// lifetime; it is never a claim of reload-safe storage.
const failedMirrorDrafts = new WeakMap<object, DraftRecord>()
// A restored query can share a restarted account-version key. Revalidate it
// on the first mount in this app session without refetching on every remount.
// Weak references let query-cache eviction release the bookkeeping too.
const refreshedDraftQueries = new WeakSet<object>()
// Lightweight per-scope fan-out so sibling useComposerDraft consumers on the
// same scope observe mirrored saves immediately without firing QueryCache
// events on every keystroke.
const localDraftListeners = new Map<string, Set<() => void>>()

const notifySiblingLocalDraftListeners = (
  storageKey: string,
  sender: () => void
) => {
  const listeners = localDraftListeners.get(storageKey)
  if (!listeners || listeners.size <= 1) return
  for (const listener of listeners) {
    if (listener !== sender) listener()
  }
}

/**
 * Durable composer-draft storage for ONE composer.
 *
 * Every composer in the app — the Ditto composer and its thread replies via
 * `usePromptStorage`, each connected-chat conversation, each connector's
 * private "ask Ditto" channel — goes through this hook, so all of them share
 * one key scheme, one precedence rule and one flush path. See
 * `src/lib/composerDrafts.ts` for why a local mirror exists at all.
 */
export function useComposerDraft(
  options: UseComposerDraftOptions
): ComposerDraft {
  const { user, accountScopedStateVersion } = useAuth()
  const queryClient = useQueryClient()
  // Keep the query object's identity for the mirror WeakMaps. An exact
  // QueryCache.find still walks every cached query on every thread switch.
  const cachedDraft = (current: DraftScope) => {
    const { queryHash } = queryClient.defaultQueryOptions({
      queryKey: [...composerDraftKey(current), current.uid],
    })
    return queryClient.getQueryCache().get(queryHash)
  }
  const [durable, setDurable] = createSignal(true)

  const enabled = () => options.enabled?.() ?? true
  const localOnly = () =>
    typeof options.localOnly === "function"
      ? options.localOnly()
      : !!options.localOnly

  const ownerUid = (): string | null => {
    const signedInUid = user()?.uid
    if (signedInUid) return signedInUid
    if (!localOnly()) return null
    const fallback = options.anonymousOwnerID?.()
    return fallback ? fallback : null
  }

  const scope = createMemo<DraftScope | null>(() => {
    const uid = ownerUid()
    if (!uid) return null
    const agentID = options.agentID()
    if (!agentID) return null
    return {
      accountVersion: accountScopedStateVersion(),
      uid,
      agentID,
      kgID: options.kgID(),
      ...(localOnly() ? { localOnly: true } : {}),
    }
  })

  const scopeKey = () => {
    const current = scope()
    return current ? draftStorageKey(current) : ""
  }

  // A debounced write must never execute under a different account than the
  // one that typed it. Installed once per hook; the guard is a pure comparison
  // against live auth, so the last installer's version is equivalent.
  setDraftWriteGuard(
    (candidate) =>
      candidate.uid === user()?.uid &&
      candidate.accountVersion === accountScopedStateVersion()
  )

  onSettled(() => {
    installDraftUnloadFlush()
  })

  let accountRefreshScheduled = false
  let accountChangedWhileScheduled = false
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  // An account change invalidates every queued write and every mirror that is
  // not this account's.
  createEffect(
    () => `${accountScopedStateVersion()}:${user()?.uid ?? ""}`,
    (accountScope, previous) => {
      if (previous !== undefined) {
        accountChangedWhileScheduled = true
        cancelDraftWrites()
        const sep = accountScope.indexOf(":")
        const accountVersion = Number(accountScope.slice(0, sep))
        const uid = accountScope.slice(sep + 1)
        if (uid) {
          pruneDraftsOutsideAccount({
            accountVersion,
            uid,
          })
          // `pruneDraftsOutsideAccount` may restore retained dirty drafts for
          // the newly active owner after `localRecord` already evaluated on
          // the scope change; bump `localRevision` so they are observed.
          lastMirroredWrite = null
          setLocalRevision((value) => value + 1)
        }
      }
      if (accountRefreshScheduled) return
      accountRefreshScheduled = true
      // User and account version can change in either order in one turn.
      // Re-read the final scope after both updates and mark only its cached
      // server draft stale. The version counter starts over after a reload, so
      // a persisted query from an earlier session can otherwise look fresh
      // even though its draft has since changed on the server.
      queueMicrotask(() => {
        accountRefreshScheduled = false
        const accountChanged = accountChangedWhileScheduled
        accountChangedWhileScheduled = false
        const current = scope()
        if (disposed || !current || current.localOnly) return
        const key = [...composerDraftKey(current), current.uid]
        // A missing or pending query already starts its own fetch. Avoid a
        // second request, and join a cached query's in-flight read if any.
        const cached = cachedDraft(current)
        if (!cached) return
        if (!cached.state.dataUpdatedAt) {
          // A cold query already fetching will provide its own fresh copy.
          if (cached.state.fetchStatus === "fetching")
            refreshedDraftQueries.add(cached)
          return
        }
        if (!accountChanged && refreshedDraftQueries.has(cached)) return
        refreshedDraftQueries.add(cached)
        void queryClient.invalidateQueries(
          { queryKey: key, exact: true },
          { cancelRefetch: false }
        )
      })
    }
  )

  /**
   * The local mirror for the CURRENT scope, read synchronously.
   *
   * Re-read on every scope change rather than cached across scopes: this is
   * what makes a reload restore instantly, and what makes it restore even
   * when the network never answers.
   */
  // Declared BEFORE the mirror memo below, which reads `dataUpdatedAt`.
  // A memo that references a `const` declared later throws TDZ the first
  // time it runs, and typecheck cannot see it through the closure.
  const query = useDittoQuery({
    queryKey: () => {
      const current = scope()
      return current
        ? composerDraftKey(current)
        : (["agentDraft", "anonymous"] as const)
    },
    url: () => {
      const current = scope()
      return current ? agentDraftPath(current.agentID, current.kgID) : ""
    },
    schema: AgentDraftSchema,
    fallback: { agentID: "main", kgID: "", prompt: "", updatedAt: 0 },
    // A local-only composer has no server row to read. While the shared-agents
    // registry is still loading on cold reload, hold personal non-main draft
    // GETs so shared personal agents resolve `?agentOwner=` instead of `?kg=`.
    enabled: () => {
      const current = scope()
      if (!enabled() || current === null || localOnly()) return false
      if (
        current.kgID === "" &&
        current.agentID !== "main" &&
        !getSharedAgentForThread(current.agentID) &&
        isSharedAgentsLoading()
      ) {
        return false
      }
      return true
    },
    staleTime: 60 * 1000, // 60s — prevent a refetch while the user is typing
    refetchOnMount: false, // only fetch on initial load per composer
  })

  const failedMirror = (current: DraftScope) => {
    const cached = cachedDraft(current)
    return cached ? failedMirrorDrafts.get(cached) : undefined
  }
  const rememberMirrorResult = (
    current: DraftScope,
    record: DraftRecord,
    mirrored: boolean
  ): void => {
    const cached = cachedDraft(current)
    if (mirrored) {
      if (cached) failedMirrorDrafts.delete(cached)
      return
    }
    const owner =
      cached ??
      queryClient.getQueryCache().build(queryClient, {
        queryKey: [...composerDraftKey(current), current.uid],
      })
    failedMirrorDrafts.set(owner, { ...record, dirty: true })
  }
  const cacheRevision = useQueryCacheRevision(() => {
    const current = scope()
    return current
      ? [...composerDraftKey(current), current.uid]
      : ["agentDraft", "anonymous"]
  })
  const [localRevision, setLocalRevision] = createSignal(0)
  // Avoid re-reading and JSON.parsing localStorage immediately after our own
  // mirrored save on every keystroke; cleared on any external/cache/scope update.
  let lastMirroredWrite: {
    storageKey: string
    localRevision: number
    cacheRevision: number
    dataUpdatedAt: number
    record: DraftRecord
  } | null = null
  const onSiblingLocalDraftWrite = () => {
    lastMirroredWrite = null
    setLocalRevision((value) => value + 1)
  }
  createEffect(scopeKey, (key) => {
    lastMirroredWrite = null
    if (!key) return
    let listeners = localDraftListeners.get(key)
    if (!listeners) {
      listeners = new Set()
      localDraftListeners.set(key, listeners)
    }
    listeners.add(onSiblingLocalDraftWrite)
    return () => {
      listeners.delete(onSiblingLocalDraftWrite)
      if (listeners.size === 0) localDraftListeners.delete(key)
    }
  })
  const localRecord = createMemo<DraftRecord | null>(() => {
    const current = scope()
    if (!current) return null
    // Depend on the save counter so a fresh mirror is observed after a write.
    const rev = localRevision()
    const cacheRev = cacheRevision()
    // And re-read when fresh server data arrives. A successful server write
    // clears the record's `dirty` flag in STORAGE, from `runWrite`, which has
    // no reactivity — so without this the memo keeps the unsynced copy until
    // the next keystroke, and an update from another device would lose to a
    // stale local record for that window.
    //
    // `dataUpdatedAt` only, never `.data`: this memo is read where a Suspense
    // registration would evict the composer, and that is the whole point of
    // the pattern documented on `serverDraft` below. The cache revision also
    // observes explicit failed writes from another mounted consumer, even when
    // those writes share one dataUpdatedAt clock value.
    const updatedAt = query.dataUpdatedAt
    const failed = failedMirror(current)
    if (failed) return failed
    if (
      lastMirroredWrite &&
      lastMirroredWrite.storageKey === draftStorageKey(current) &&
      lastMirroredWrite.localRevision === rev &&
      lastMirroredWrite.cacheRevision === cacheRev &&
      lastMirroredWrite.dataUpdatedAt === updatedAt
    ) {
      return lastMirroredWrite.record
    }
    return readLocalDraft(current)
  })
  createEffect(
    () => {
      const current = scope()
      localRecord()
      return !current || !failedMirror(current)
    },
    (durable) => {
      // A successful write by any consumer of this exact Query retires its
      // failed mirror, so every consumer must recover its durability status.
      setDurable(durable)
    }
  )

  /**
   * The server's copy, read WITHOUT registering with a Suspense boundary.
   *
   * This is a memo — a tracked render scope — so a plain `query.data` read
   * here permanently registers this scope with the nearest enclosing
   * `<Suspense>`, which for an always-mounted composer is the app-wide
   * boundary above `#main-content`. Any later observer emission on the query
   * then leaves the resource unresolved for a microtask, flips that boundary,
   * and remounts the whole shell — losing scroll and focus on every surface.
   * (Measured: `settings-mcp-interactions-preserve-scroll-and-draft` followed
   * by `repo-mention-keeps-composer-focused` reported
   * `mainContentRemovals=1, composerRemovals=1`. Each scenario passed alone.)
   *
   * The previous code got away with reading `.data` because it did so from a
   * getter that only ever ran inside an effect, and effects do not suspend.
   * Tracking `isSuccess` + `dataUpdatedAt` (plain store properties) and
   * reading the data untracked keeps the reactivity without the registration.
   * Same pattern as `useRegionStatus`.
   */
  const serverDraft = createMemo(() => {
    if (localOnly()) return { prompt: "", updatedAt: 0 }
    if (!enabled() || !query.isSuccess) return undefined
    cacheRevision()
    void query.dataUpdatedAt
    const data = untrack(() => queryData(query)) as AgentDraft | undefined
    if (!data) return undefined
    return {
      prompt: data.prompt,
      updatedAt: data.updatedAt ?? 0,
      ...(data.metadata ? { meta: snapshot(data.metadata) as DraftMeta } : {}),
    }
  })

  const resolvedDraft = createMemo(() => {
    const current = scope()
    if (!current) return undefined
    const local = localRecord()
    const server = serverDraft()
    // Nothing to say yet: no mirror on this device AND no answer from the
    // server. Returning undefined (not an empty draft) is what stops a
    // composer from being "hydrated to empty" before its draft arrives.
    if (!local && server === undefined) return undefined
    const original = resolveDraftHydration(local, server)
    const reconciled = reconcileConfirmedConnectorDraft(current, original)
    return { original, reconciled }
  })
  const hydration = () => resolvedDraft()?.reconciled

  const draftSyncOwnership = (captured: DraftScope) => {
    const principal = user()
    const canSync = () =>
      user() === principal &&
      captured.uid === user()?.uid &&
      captured.accountVersion === accountScopedStateVersion() &&
      failedMirror(captured) === undefined
    return {
      canSync,
      onSynced: (record: DraftRecord): void => {
        if (!canSync()) return
        const key = [...composerDraftKey(captured), captured.uid]
        // The store invokes this only after the matching local mirror persists.
        // Cancel older snapshots at the ACK boundary before publishing that row.
        void queryClient.cancelQueries({ queryKey: key, exact: true })
        queryClient.setQueryData<AgentDraft>(key, {
          agentID: captured.agentID,
          kgID: captured.kgID ?? "",
          prompt: record.prompt,
          updatedAt: record.updatedAt,
          ...(record.meta ? { metadata: record.meta } : {}),
        })
      },
    }
  }

  const save = (prompt: string, meta?: DraftMeta) => {
    const current = scope()
    if (!current || !enabled()) return
    const record: DraftRecord = {
      prompt,
      updatedAt: Date.now(),
      ...(meta ? { meta } : {}),
    }
    const mirrored = saveDraft(current, record, draftSyncOwnership(current))
    rememberMirrorResult(current, record, mirrored)
    setDurable(mirrored)
    const storageKey = draftStorageKey(current)
    const nextLocalRev = untrack(localRevision) + 1
    lastMirroredWrite = mirrored
      ? {
          storageKey,
          localRevision: nextLocalRev,
          cacheRevision: untrack(cacheRevision),
          dataUpdatedAt: untrack(() => query.dataUpdatedAt),
          record: { ...record, dirty: true },
        }
      : null
    setLocalRevision(nextLocalRev)
    notifySiblingLocalDraftListeners(storageKey, onSiblingLocalDraftWrite)
    // When localStorage mirrored the draft synchronously, switching away and
    // back already reads the dirty local mirror immediately, and `onSynced`
    // updates the query cache once the debounced server save settles. Skipping
    // `setQueryData` on every mirrored keystroke avoids firing QueryCache
    // listeners and observer notifications per character. When localStorage
    // refuses the write (`!mirrored`), keep updating the query cache in memory
    // so the session retains the draft and notifies sibling consumers.
    if (!mirrored) {
      queryClient.setQueryData<AgentDraft>(
        [...composerDraftKey(current), current.uid],
        {
          agentID: current.agentID,
          kgID: current.kgID ?? "",
          prompt,
          updatedAt: record.updatedAt,
          ...(meta ? { metadata: meta } : {}),
        }
      )
    }
  }

  const discard = () => {
    const current = scope()
    if (!current) return
    lastMirroredWrite = null
    const previous = failedMirror(current) ?? readLocalDraft(current)
    const outstanding = previous
      ? reconcileConfirmedConnectorDraft(current, previous).meta
      : undefined
    const retry = outstanding?.connectorRetry ?? outstanding?.connectorSend
    const mirrored = discardDraft(current)
    // A refused clear must not make an unchanged uncertain send a fresh
    // operation when the user retypes it. Keep only retry identity, never the
    // sent text, ownership marker, attachments or reply. Known receipts above
    // have already retired their identity.
    const record: DraftRecord = {
      prompt: "",
      updatedAt: Date.now(),
      ...(!mirrored && retry ? { meta: { connectorRetry: retry } } : {}),
    }
    rememberMirrorResult(current, record, mirrored)
    setDurable(mirrored)
    setLocalRevision((value) => value + 1)
    queryClient.setQueryData<AgentDraft>(
      [...composerDraftKey(current), current.uid],
      {
        agentID: current.agentID,
        kgID: current.kgID ?? "",
        prompt: "",
        updatedAt: record.updatedAt,
        ...(record.meta ? { metadata: record.meta } : {}),
      }
    )
  }

  const discardSent = (captured: DraftScope, actionId: string): boolean => {
    rememberConfirmedConnectorIntent(captured, actionId)
    // A completed request must never recreate a pruned account's mirror or
    // dispatch a draft DELETE under the newly selected account.
    if (
      captured.uid !== ownerUid() ||
      captured.accountVersion !== accountScopedStateVersion()
    )
      return false
    // An explicitly failed write is newer by ownership, including same-clock
    // text that replaced an in-flight send. A stale GET cannot supersede it.
    const local = failedMirror(captured) ?? readLocalDraft(captured)
    // Without a known failed write, retain the existing mirror-first rule.
    const cached = local
      ? undefined
      : queryClient.getQueryData<AgentDraft>([
          ...composerDraftKey(captured),
          captured.uid,
        ])
    const record =
      local ??
      (cached && {
        prompt: cached.prompt,
        updatedAt: cached.updatedAt,
        meta: cached.metadata,
      })
    if (!record) return false
    const reconciled = reconcileConfirmedConnectorDraft(captured, record)
    if (reconciled === record) return false
    const cleared = !reconciled.prompt && !reconciled.meta
    const mirrored = cleared
      ? discardDraft(captured)
      : saveDraft(captured, reconciled, draftSyncOwnership(captured))
    rememberMirrorResult(captured, reconciled, mirrored)
    if (draftStorageKey(captured) === scopeKey()) setDurable(mirrored)
    lastMirroredWrite = null
    queryClient.setQueryData<AgentDraft>(
      [...composerDraftKey(captured), captured.uid],
      {
        agentID: captured.agentID,
        kgID: captured.kgID ?? "",
        prompt: reconciled.prompt,
        updatedAt: reconciled.updatedAt,
        ...(reconciled.meta ? { metadata: reconciled.meta } : {}),
      }
    )
    setLocalRevision((value) => value + 1)
    return cleared
  }

  const retireRejected = (captured: DraftScope, actionId: string): boolean => {
    if (
      !actionId ||
      captured.uid !== ownerUid() ||
      captured.accountVersion !== accountScopedStateVersion()
    )
      return false
    lastMirroredWrite = null
    const failed = failedMirror(captured)
    const local = failed ?? readLocalDraft(captured)
    const key = [...composerDraftKey(captured), captured.uid]
    const cached = queryClient.getQueryData<AgentDraft>(key)
    if (!local && !cached) return false
    const resolved = resolveDraftHydration(
      local,
      cached && {
        prompt: cached.prompt,
        updatedAt: cached.updatedAt,
        meta: cached.metadata,
      }
    )
    const original: DraftRecord = {
      prompt: resolved.prompt,
      updatedAt: resolved.updatedAt,
      ...(resolved.meta ? { meta: resolved.meta } : {}),
    }
    const meta = { ...original.meta }
    let matched = false
    if (meta.connectorSend?.actionId === actionId) {
      delete meta.connectorSend
      matched = true
    }
    if (meta.connectorRetry?.actionId === actionId) {
      delete meta.connectorRetry
      matched = true
    }
    if (!matched) return false
    const retired = { ...original, meta, updatedAt: Date.now() }
    const mirrored = saveDraft(captured, retired, {
      requireLocalMirror: true,
      ...draftSyncOwnership(captured),
    })
    const record = mirrored ? retired : original
    rememberMirrorResult(captured, record, mirrored)
    if (draftStorageKey(captured) === scopeKey()) setDurable(mirrored)
    if (mirrored) void queryClient.cancelQueries({ queryKey: key, exact: true })
    queryClient.setQueryData<AgentDraft>(key, {
      agentID: captured.agentID,
      kgID: captured.kgID ?? "",
      prompt: record.prompt,
      updatedAt: record.updatedAt,
      metadata: record.meta,
    })
    setLocalRevision((value) => value + 1)
    return mirrored
  }

  // Hydration already hides acknowledged content; reconcile the durable/server
  // copies only once their exact owner is active again.
  let lastRepairObservation: string | undefined
  createEffect(
    () => ({ current: scope(), resolved: resolvedDraft() }),
    ({ current, resolved }) => {
      if (!current || !resolved || resolved.original === resolved.reconciled) {
        lastRepairObservation = undefined
        return
      }
      // A refused mirror write leaves the same acknowledged record in storage.
      // Our cache/local revision updates must not repeatedly repair that record.
      // Reconciliation generates updatedAt, so only its semantic result belongs
      // in this observation; a new draft, owner or receipt result can retry.
      const observation = JSON.stringify([
        draftStorageKey(current),
        resolved.original,
        resolved.reconciled.prompt,
        resolved.reconciled.meta,
      ])
      if (observation === lastRepairObservation) return
      lastRepairObservation = observation
      untrack(() => {
        const record = resolved.reconciled
        if (!record.prompt && !record.meta) discard()
        else save(record.prompt, record.meta)
      })
    }
  )

  return {
    scope,
    scopeKey,
    hydration,
    isLoading: () => query.isPending,
    isDurable: durable,
    save,
    discard,
    discardSent,
    retireRejected,
  }
}
