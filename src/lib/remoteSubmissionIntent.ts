import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import {
  discardDraft,
  type DraftAttachmentRef,
  type DraftMeta,
  type DraftScope,
  localDraftAgentIDs,
  readLocalDraft,
  REMOTE_SUBMISSION_DRAFT_PREFIX,
  writeLocalDraft,
} from "@/lib/composerDrafts"

type IntentMeta = DraftMeta & {
  remoteSubmission?: {
    attemptId: string
    ownerAccountVersion: number
    inputRevision: number
    fileRevision: number
  }
}
export type RemoteSubmissionIntent = {
  scope: DraftScope
  digest: string
  payload: string | null
  attemptId: string | null
}

// Only text and durable file descriptors enter this identity. Verified blob
// IDs, signed URLs and runtime File objects never enter local storage.
export const remoteSubmissionPayload = (
  text: string,
  refs: readonly DraftAttachmentRef[]
) =>
  JSON.stringify([
    text,
    refs.map((ref) => [
      ref.name,
      ref.size ?? 0,
      ref.type ?? "",
      ref.sha256 ?? "",
    ]),
  ])

// Page account versions protect callbacks, but reset on reload. The durable
// identity is the UID; this namespace always uses version0 in the draft store.
export function remoteSubmissionIntents(
  scope: RemoteSessionScope,
  api: string
): RemoteSubmissionIntent[] {
  const result: RemoteSubmissionIntent[] = []
  for (const agentID of localDraftAgentIDs(
    {
      uid: scope.user.uid,
      accountVersion: 0,
      kgID: scope.graphKgId,
    },
    { requireReadable: true }
  )) {
    if (!agentID.startsWith(REMOTE_SUBMISSION_DRAFT_PREFIX)) continue
    try {
      const tuple: unknown = JSON.parse(
        agentID.slice(REMOTE_SUBMISSION_DRAFT_PREFIX.length)
      )
      if (
        !Array.isArray(tuple) ||
        tuple.length !== 4 ||
        tuple[0] !== api ||
        tuple[1] !== scope.threadId ||
        tuple[2] !== scope.controlId ||
        typeof tuple[3] !== "string" ||
        !/^[a-f0-9]{64}$/.test(tuple[3])
      )
        continue
      const key: DraftScope = {
        uid: scope.user.uid,
        accountVersion: 0,
        kgID: scope.graphKgId,
        agentID,
        localOnly: true,
      }
      const record = readLocalDraft(key)
      const attempt = (record?.meta as IntentMeta | undefined)?.remoteSubmission
        ?.attemptId
      // A recognized but unreadable local intent is uncertain, not evidence
      // that this scope is safe to resend. Explicit acknowledgement can retire it.
      result.push({
        scope: key,
        digest: tuple[3],
        payload: record?.prompt ?? null,
        attemptId: typeof attempt === "string" ? attempt : null,
      })
    } catch {
      /* Unrelated/foreign identities are never adopted. */
    }
  }
  return result
}

const lockName = (digest: string) => `ditto:remote-submission:${digest}`

export async function prepareRemoteSubmissionIntent(
  scope: RemoteSessionScope,
  api: string,
  payload: string,
  revisions: { inputRevision: number; fileRevision: number },
  isCurrent: () => boolean
): Promise<
  | { kind: "ready"; intent: RemoteSubmissionIntent }
  | { kind: "blocked" | "stale" | "unavailable" }
> {
  try {
    if (!isCurrent()) return { kind: "stale" }
    if (!navigator.locks?.request || !crypto.subtle)
      return { kind: "unavailable" }
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        JSON.stringify([
          scope.user.uid,
          scope.graphKgId,
          api,
          scope.threadId,
          scope.controlId,
          payload,
        ])
      )
    )
    const digest = Array.from(new Uint8Array(bytes), (n) =>
      n.toString(16).padStart(2, "0")
    ).join("")
    return await navigator.locks.request(
      lockName(digest),
      { mode: "exclusive" },
      () => {
        if (!isCurrent()) return { kind: "stale" } as const
        if (
          remoteSubmissionIntents(scope, api).some(
            (intent) => intent.payload === null || intent.payload === payload
          )
        )
          return { kind: "blocked" } as const
        const key: DraftScope = {
          uid: scope.user.uid,
          accountVersion: 0,
          kgID: scope.graphKgId,
          localOnly: true,
          agentID:
            REMOTE_SUBMISSION_DRAFT_PREFIX +
            JSON.stringify([api, scope.threadId, scope.controlId, digest]),
        }
        const attemptId = crypto.randomUUID()
        const meta: IntentMeta = {
          remoteSubmission: {
            attemptId,
            ownerAccountVersion: scope.accountVersion,
            ...revisions,
          },
        }
        // No eviction: preparing a new request must not discard current input or
        // an earlier unresolved operation merely to make this request possible.
        if (
          !writeLocalDraft(
            key,
            { prompt: payload, meta, updatedAt: Date.now() },
            { evictOnQuota: false }
          )
        )
          return { kind: "unavailable" } as const
        const persisted = readLocalDraft(key)
        if (
          persisted?.prompt !== payload ||
          (persisted.meta as IntentMeta | undefined)?.remoteSubmission
            ?.attemptId !== attemptId
        ) {
          // This candidate has never left preparation, and this callback still
          // holds its payload lock. Retire only this newly written key; a failed
          // removal remains fenced rather than erasing an unknown earlier send.
          discardDraft(key)
          return { kind: "unavailable" } as const
        }
        return {
          kind: "ready",
          intent: { scope: key, digest, payload, attemptId },
        } as const
      }
    )
  } catch {
    return { kind: "unavailable" }
  }
}

export async function releaseRemoteSubmissionIntent(
  intent: RemoteSubmissionIntent,
  isCurrent: () => boolean
): Promise<boolean> {
  try {
    if (!navigator.locks?.request) return false
    return await navigator.locks.request(
      lockName(intent.digest),
      { mode: "exclusive" },
      () => {
        if (!isCurrent()) return false
        const record = readLocalDraft(intent.scope)
        const attempt = (record?.meta as IntentMeta | undefined)
          ?.remoteSubmission?.attemptId
        if (
          (typeof attempt === "string" ? attempt : null) !== intent.attemptId ||
          (record?.prompt ?? null) !== intent.payload
        )
          return false
        // localOnly discard verifies removal. A failed clear must not unlock a
        // retry, and an old response must never delete a newer attempt's marker.
        return discardDraft(intent.scope)
      }
    )
  } catch {
    return false
  }
}
