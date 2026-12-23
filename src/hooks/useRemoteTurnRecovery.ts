import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import type { SessionControl } from "@/api/sessionControl"
import { getAPIBaseURL } from "@/firebaseConfig"
import type { RemoteAttachment } from "@/hooks/useRemoteAttachments"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import {
  clearLocalDraft,
  type DraftAttachmentRef,
  type DraftMeta,
  type DraftScope,
  localDraftAgentIDs,
  readLocalDraft,
  REMOTE_TURN_RECOVERY_DRAFT_PREFIX,
  writeLocalDraft,
} from "@/lib/composerDrafts"

const RECOVERY_PREFIX = REMOTE_TURN_RECOVERY_DRAFT_PREFIX
const terminalRecoveryStatus = (status: string) =>
  ["failed", "finished", "unsupported", "interrupted"].includes(status)
// Local-only lifecycle proof for this record's exact turn, never server draft
// metadata. Unknown/live predecessors must survive a different tab's ACK.
type RecoveryMeta = DraftMeta & { remoteRecoveryTerminal?: true }
type PreparedRecovery = {
  scope: RemoteSessionScope
  api: string
  previousAgentIDs: string[]
}

export function remoteRecoveryScope(
  scope: RemoteSessionScope,
  api: string,
  turnId: string
): DraftScope {
  return {
    uid: scope.user.uid,
    accountVersion: scope.accountVersion,
    kgID: scope.graphKgId,
    agentID: `${RECOVERY_PREFIX}${JSON.stringify([api, scope.threadId, scope.controlId, turnId])}`,
    localOnly: true,
  }
}

/** A delivery ACK is not a successful host execution. Keep a recovery copy
 * apart from the current compose intent; only an explicit action restores it.
 * File bytes and verified upload IDs remain in memory, never in the mirror.
 */
export function useRemoteTurnRecovery(options: {
  scope: Accessor<RemoteSessionScope | null>
  lastTurn: Accessor<SessionControl["lastTurn"]>
}) {
  const [revision, setRevision] = createSignal(0)
  let disposed = false
  const [recent, setRecent] = createSignal<{
    scope: RemoteSessionScope
    api: string
    turnId: string
    prompt: string
    refs: DraftAttachmentRef[]
    files: RemoteAttachment[]
  } | null>(null)
  onCleanup(() => {
    disposed = true
    setRecent(null)
  })

  const prepare = (
    scope: RemoteSessionScope,
    api: string
  ): PreparedRecovery | null => {
    if (disposed || scope !== options.scope() || api !== getAPIBaseURL())
      return null
    const previousAgentIDs = localDraftAgentIDs({
      uid: scope.user.uid,
      accountVersion: scope.accountVersion,
      kgID: scope.graphKgId,
    }).filter((agentID) => {
      if (!agentID.startsWith(RECOVERY_PREFIX)) return false
      try {
        const tuple: unknown = JSON.parse(agentID.slice(RECOVERY_PREFIX.length))
        if (
          !(
            Array.isArray(tuple) &&
            tuple.length === 4 &&
            tuple[0] === api &&
            tuple[1] === scope.threadId &&
            tuple[2] === scope.controlId &&
            typeof tuple[3] === "string"
          )
        )
          return false
        const record = readLocalDraft(remoteRecoveryScope(scope, api, tuple[3]))
        const observed = options.lastTurn()
        return (
          (record?.meta as RecoveryMeta | undefined)?.remoteRecoveryTerminal ===
            true ||
          (observed?.turnId === tuple[3] &&
            terminalRecoveryStatus(observed.status))
        )
      } catch {
        return false
      }
    })
    return { scope, api, previousAgentIDs }
  }

  const remember = (
    prepared: PreparedRecovery | null,
    turnId: string,
    prompt: string,
    files: RemoteAttachment[]
  ): boolean => {
    if (disposed || !prepared) return false
    const { scope, api } = prepared
    if (scope !== options.scope() || api !== getAPIBaseURL()) return false
    const refs: DraftAttachmentRef[] = files.map(({ file, uploaded }) => ({
      name: file.name,
      size: file.size,
      type: file.type,
      ...(uploaded ? { sha256: uploaded.receipt.hash } : {}),
    }))
    const saved = writeLocalDraft(
      remoteRecoveryScope(scope, api, turnId),
      { prompt, updatedAt: Date.now(), meta: { attachments: refs } },
      { evictOnQuota: false }
    )
    if (saved) {
      const current = remoteRecoveryScope(scope, api, turnId)
      // Only confirmed terminal predecessors captured before POST may retire.
      // A different tab's live turn or a newer admission is still recoverable.
      // Never enumerate again after ACK.
      for (const agentID of prepared.previousAgentIDs)
        if (agentID !== current.agentID)
          clearLocalDraft({ ...current, agentID })
    }
    setRecent({ scope, api, turnId, prompt, refs, files })
    setRevision((value) => value + 1)
    return saved
  }

  // Retire the runtime copy on scope/API change, and the local mirror once
  // this exact turn is confirmed finished.
  createEffect(
    () => ({
      scope: options.scope(),
      api: getAPIBaseURL(),
      current: recent(),
      turn: options.lastTurn(),
    }),
    ({ scope, api, current, turn }) => {
      if (current && (current.scope !== scope || current.api !== api))
        setRecent(null)
      if (!scope || !turn) return
      const key = remoteRecoveryScope(scope, api, turn.turnId)
      const record = readLocalDraft(key)
      if (turn.status !== "finished" && terminalRecoveryStatus(turn.status)) {
        if (
          record &&
          !(record.meta as RecoveryMeta | undefined)?.remoteRecoveryTerminal
        ) {
          const meta: RecoveryMeta = {
            ...record.meta,
            remoteRecoveryTerminal: true,
          }
          writeLocalDraft(key, { ...record, meta }, { evictOnQuota: false })
        }
        return
      }
      if (turn.status !== "finished") return
      if (record?.prompt || record?.meta?.attachments?.length) {
        clearLocalDraft(key)
        setRevision((value) => value + 1)
      }
      if (current?.scope === scope && current.turnId === turn.turnId)
        setRecent(null)
    }
  )

  const failure = createMemo(() => {
    revision()
    const scope = options.scope()
    const turn = options.lastTurn()
    if (!scope || turn?.status !== "failed") return null
    const api = getAPIBaseURL()
    const current = recent()
    const runtime =
      current?.scope === scope &&
      current.api === api &&
      current.turnId === turn.turnId
        ? current
        : null
    const record =
      readLocalDraft(remoteRecoveryScope(scope, api, turn.turnId)) ??
      (runtime
        ? { prompt: runtime.prompt, meta: { attachments: runtime.refs } }
        : null)
    if (!record || (!record.prompt && !record.meta?.attachments?.length))
      return null
    return {
      scope,
      api,
      turnId: turn.turnId,
      prompt: record.prompt,
      refs: record.meta?.attachments ?? [],
      files: runtime?.files ?? [],
    }
  })
  return { prepare, remember, failure }
}
