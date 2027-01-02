import type { RollbackData } from "@/hooks/useConversationHistory"
import { createSignal } from "solid-js"
import type { ComposerContextMention } from "@/lib/contextMentions"
import { retainPendingSessionDraft } from "@/lib/draftSessionRetention"

/** An action's unsent user draft, held only in this tab across a remount. */
export type ActionDraftRecovery = {
  identity: string
  uid: string
  draft: string
  placed: string
  images: Array<string | File>
  documents: File[]
  audios: File[]
  mentions: ComposerContextMention[]
  replyTo?: RollbackData["replyTo"]
}

type Entry = { data: ActionDraftRecovery; release: () => void }
const recoveries = new Map<string, Entry[]>()
const [recoveryRevision, setRecoveryRevision] = createSignal(0)
export const actionDraftRecoveryRevision = recoveryRevision

const forgetEntry = (identity: string, entry: Entry) => {
  const entries = recoveries.get(identity)
  if (!entries) return
  const remaining = entries.filter((value) => value !== entry)
  if (remaining.length) recoveries.set(identity, remaining)
  else recoveries.delete(identity)
  setRecoveryRevision((value) => value + 1)
}

export function rememberActionDraftRecovery(data: ActionDraftRecovery): void {
  if (!data.uid) return
  const entry: Entry = { data, release: () => {} }
  entry.release = retainPendingSessionDraft(data.uid, () =>
    forgetEntry(data.identity, entry)
  )
  recoveries.set(data.identity, [
    ...(recoveries.get(data.identity) ?? []),
    entry,
  ])
  setRecoveryRevision((value) => value + 1)
}

export function takeActionDraftRecoveries(
  identity: string
): ActionDraftRecovery[] {
  const entries = recoveries.get(identity)
  if (!entries) return []
  recoveries.delete(identity)
  for (const entry of entries) entry.release()
  setRecoveryRevision((value) => value + 1)
  return entries.map((entry) => entry.data)
}
