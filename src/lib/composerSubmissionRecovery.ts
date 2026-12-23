/** A submission may consume/restore only the revision and scope that it owns. */
export interface SubmissionDraft {
  messageText: string
  images: readonly (string | File)[]
  documents: readonly File[]
  audios: readonly File[]
  mentions: readonly unknown[]
  replyTo?: string
}

type DraftField = keyof SubmissionDraft
const fields: readonly DraftField[] = [
  "messageText",
  "images",
  "documents",
  "audios",
  "mentions",
  "replyTo",
]

export interface ComposerRevision {
  scope: string
  epoch: number
  revision: number
  fields: Record<DraftField, number>
}

const sameField = (
  left: SubmissionDraft[DraftField],
  right: SubmissionDraft[DraftField]
) => {
  if (
    typeof left === "string" ||
    typeof right === "string" ||
    left === undefined ||
    right === undefined
  ) {
    return (left ?? "") === (right ?? "")
  }
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  )
}

/** Observe synchronously from Solid so typing then deleting is still a new revision. */
export function createComposerRevisionTracker() {
  let previous: SubmissionDraft | undefined
  let state: ComposerRevision = {
    scope: "",
    epoch: 0,
    revision: 0,
    fields: {
      messageText: 0,
      images: 0,
      documents: 0,
      audios: 0,
      mentions: 0,
      replyTo: 0,
    },
  }
  const observe = (scope: string, draft: SubmissionDraft): ComposerRevision => {
    const scopeChanged = state.scope !== scope
    const changed = fields.filter(
      (field) => !previous || !sameField(previous[field], draft[field])
    )
    if (scopeChanged || changed.length) {
      const revision = state.revision + 1
      state = {
        scope,
        epoch: state.epoch + (scopeChanged ? 1 : 0),
        revision,
        fields: Object.fromEntries(
          fields.map((field) => [
            field,
            scopeChanged || changed.includes(field)
              ? revision
              : state.fields[field],
          ])
        ) as ComposerRevision["fields"],
      }
      previous = {
        messageText: draft.messageText,
        images: [...draft.images],
        documents: [...draft.documents],
        audios: [...draft.audios],
        mentions: [...draft.mentions],
        replyTo: draft.replyTo ?? "",
      }
    }
    return { ...state, fields: { ...state.fields } }
  }
  const sameScope = (lease: ComposerRevision, current: ComposerRevision) =>
    lease.scope === current.scope && lease.epoch === current.epoch
  return {
    observe,
    sameScope,
    owns: (lease: ComposerRevision, current: ComposerRevision) =>
      sameScope(lease, current) && lease.revision === current.revision,
    ownsField: (
      lease: ComposerRevision,
      current: ComposerRevision,
      field: DraftField
    ) =>
      sameScope(lease, current) &&
      lease.fields[field] === current.fields[field],
  }
}

/** An accepted cancellation request is not necessarily a terminal canceled turn. */
export function cancellationWasConfirmed(result: {
  command: { disposition: string } | null
  event: { status?: string } | null
}): boolean {
  return [result.command?.disposition, result.event?.status].some(
    (status) =>
      status === "canceled" || status === "cancelled" || status === "stopped"
  )
}
