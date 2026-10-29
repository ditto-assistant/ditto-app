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
  type DraftScope,
  readLocalDraft,
  writeLocalDraft,
} from "@/lib/composerDrafts"

export function remoteRecoveryScope(
  scope: RemoteSessionScope,
  api: string,
  turnId: string
): DraftScope {
  return {
    uid: scope.user.uid,
    accountVersion: scope.accountVersion,
    kgID: scope.graphKgId,
    agentID: `remote-recovery:${JSON.stringify([api, scope.threadId, scope.controlId, turnId])}`,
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
  const [recent, setRecent] = createSignal<{
    scope: RemoteSessionScope
    api: string
    turnId: string
    files: RemoteAttachment[]
  } | null>(null)
  onCleanup(() => setRecent(null))

  const remember = (
    scope: RemoteSessionScope,
    api: string,
    turnId: string,
    prompt: string,
    files: RemoteAttachment[]
  ): boolean => {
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
    setRecent({ scope, api, turnId, files })
    setRevision((value) => value + 1)
    return saved
  }

  createEffect(() => {
    const scope = options.scope()
    const api = getAPIBaseURL()
    const current = recent()
    if (current && (current.scope !== scope || current.api !== api))
      setRecent(null)
    const turn = options.lastTurn()
    if (!scope || !turn || turn.status !== "finished") return
    const key = remoteRecoveryScope(scope, api, turn.turnId)
    const record = readLocalDraft(key)
    if (record?.prompt || record?.meta?.attachments?.length) {
      clearLocalDraft(key)
      setRevision((value) => value + 1)
    }
    if (current?.scope === scope && current.turnId === turn.turnId)
      setRecent(null)
  })

  const failure = createMemo(() => {
    revision()
    const scope = options.scope()
    const turn = options.lastTurn()
    if (!scope || turn?.status !== "failed") return null
    const api = getAPIBaseURL()
    const record = readLocalDraft(remoteRecoveryScope(scope, api, turn.turnId))
    if (!record || (!record.prompt && !record.meta?.attachments?.length))
      return null
    const current = recent()
    return {
      scope,
      api,
      turnId: turn.turnId,
      prompt: record.prompt,
      refs: record.meta?.attachments ?? [],
      files:
        current?.scope === scope &&
        current.api === api &&
        current.turnId === turn.turnId
          ? current.files
          : [],
    }
  })
  return { remember, failure }
}
