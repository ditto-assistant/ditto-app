import {
  type Accessor,
  createEffect,
  createSignal,
  flush,
  onCleanup,
} from "solid-js"
import { type EagerUpload, uploadEagerFile } from "@/api/eagerUploads"
import { getAPIBaseURL } from "@/firebaseConfig"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import type { DraftAttachmentRef } from "@/lib/composerDrafts"

export interface RemoteAttachment {
  key: string
  file: File
  failed?: boolean
  uploaded?: { scope: RemoteSessionScope; api: string; receipt: EagerUpload }
}
export interface MissingRemoteAttachment extends DraftAttachmentRef {
  key: string
}
type StageResult =
  | {
      kind: "ready"
      ids: string[]
      names: { id: string; name: string }[]
      keys: string[]
      revision: number
      api: string
    }
  | { kind: "stale" | "changed" | "missing" }
  | { kind: "failed"; error: unknown }

export function useRemoteAttachments(options: {
  scope: Accessor<RemoteSessionScope | null>
  canUpload: Accessor<boolean>
  onChange: () => void
}) {
  const [selected, setSelected] = createSignal<RemoteAttachment[]>([])
  const [missing, setMissing] = createSignal<MissingRemoteAttachment[]>([])
  const [revision, setRevision] = createSignal(0)
  const [uploading, setUploading] = createSignal(false)
  let disposed = false
  let job:
    | { scope: RemoteSessionScope; controller: AbortController }
    | undefined
  const abort = () => {
    job?.controller.abort()
    job = undefined
    setUploading(false)
  }
  // Abort an in-flight upload as soon as the scope changes or upload
  // permission is withdrawn.
  createEffect(
    () => [options.scope(), options.canUpload()] as const,
    ([scope, allowed]) => {
      if (job && (job.scope !== scope || !allowed)) abort()
    }
  )
  onCleanup(() => {
    disposed = true
    abort()
  })

  // Writes are deferred in Solid 2. Commit them before notifying, so the
  // caller's draft mirror reads the files it is being told about.
  const changed = () => {
    flush()
    options.onChange()
  }
  const hydrate = (refs: readonly DraftAttachmentRef[]) => {
    abort()
    setRevision((value) => value + 1)
    setSelected([])
    setMissing(refs.map((ref) => ({ ...ref, key: crypto.randomUUID() })))
    // A restored reattachment requirement must block the very next stage().
    flush()
  }
  const add = (files: Iterable<File>) => {
    if (!options.scope() || !options.canUpload()) return
    const next = Array.from(files)
    if (!next.length) return
    if (job) abort()
    setRevision((value) => value + 1)
    const remaining = [...missing()]
    for (const file of next) {
      const index = remaining.findIndex(
        (ref) => ref.name === file.name && (!ref.size || ref.size === file.size)
      )
      if (index >= 0) remaining.splice(index, 1)
    }
    setMissing(remaining)
    setSelected((current) => [
      ...current,
      ...next.map((file) => ({ key: crypto.randomUUID(), file })),
    ])
    changed()
  }
  const remove = (key: string) => {
    if (
      !selected().some((item) => item.key === key) &&
      !missing().some((item) => item.key === key)
    )
      return
    if (job) abort()
    setRevision((value) => value + 1)
    setSelected((current) => current.filter((item) => item.key !== key))
    setMissing((current) => current.filter((item) => item.key !== key))
    changed()
  }
  const draftRefs = (): DraftAttachmentRef[] => [
    ...selected().map((item) => ({
      name: item.file.name,
      size: item.file.size,
      type: item.file.type,
      ...(item.uploaded ? { sha256: item.uploaded.receipt.hash } : {}),
    })),
    ...missing().map(({ key: _key, ...ref }) => ref),
  ]
  const consume = (keys: readonly string[]) => {
    setSelected((current) => current.filter((item) => !keys.includes(item.key)))
    changed()
  }
  const count = () => selected().length + missing().length
  const snapshot = (keys: readonly string[]) =>
    selected().filter((item) => keys.includes(item.key))
  const restore = (
    items: RemoteAttachment[],
    refs: readonly DraftAttachmentRef[]
  ): boolean => {
    if (disposed) return false
    const scope = options.scope()
    if (
      count() ||
      !scope ||
      !options.canUpload() ||
      items.some(
        (item) =>
          item.uploaded?.scope !== scope ||
          item.uploaded.api !== getAPIBaseURL()
      )
    )
      return false
    setRevision((value) => value + 1)
    setSelected(items)
    setMissing(
      items.length
        ? []
        : refs.map((ref) => ({ ...ref, key: crypto.randomUUID() }))
    )
    changed()
    return true
  }

  const stage = async (scope: RemoteSessionScope): Promise<StageResult> => {
    if (disposed || scope !== options.scope()) return { kind: "stale" }
    if (missing().length) return { kind: "missing" }
    const api = getAPIBaseURL()
    const inputRevision = revision()
    const snapshot = selected()
    if (!snapshot.length)
      return {
        kind: "ready",
        ids: [],
        names: [],
        keys: [],
        revision: inputRevision,
        api,
      }
    if (!options.canUpload()) return { kind: "stale" }
    abort()
    const active = { scope, controller: new AbortController() }
    job = active
    setUploading(true)
    const current = () =>
      !disposed &&
      job === active &&
      !active.controller.signal.aborted &&
      options.scope() === scope &&
      getAPIBaseURL() === api
    const receipts = new Map<string, EagerUpload>()
    const errors: unknown[] = []
    let cursor = 0
    try {
      // Bound concurrent multipart bodies when a person selects many images.
      await Promise.all(
        Array.from({ length: Math.min(2, snapshot.length) }, async () => {
          while (cursor < snapshot.length && current()) {
            const item = snapshot[cursor++]
            try {
              const receipt =
                item.uploaded?.scope === scope && item.uploaded.api === api
                  ? item.uploaded.receipt
                  : await uploadEagerFile(item.file, {
                      user: scope.user,
                      signal: active.controller.signal,
                    })
              if (!current()) return
              receipts.set(item.key, receipt)
              setSelected((items) =>
                items.map((entry) =>
                  entry.key === item.key
                    ? {
                        ...entry,
                        failed: false,
                        uploaded: { scope, api, receipt },
                      }
                    : entry
                )
              )
              changed()
            } catch (error) {
              if (!current()) return
              errors.push(error)
              setSelected((items) =>
                items.map((entry) =>
                  entry.key === item.key ? { ...entry, failed: true } : entry
                )
              )
            }
          }
        })
      )
      if (
        !disposed &&
        options.scope() === scope &&
        revision() !== inputRevision
      )
        return { kind: "changed" }
      if (!current()) return { kind: "stale" }
      if (errors.length) return { kind: "failed", error: errors[0] }
      if (receipts.size !== snapshot.length)
        return {
          kind: "failed",
          error: new Error("Some files could not be uploaded"),
        }
      return {
        kind: "ready",
        ids: snapshot.map((item) => receipts.get(item.key)!.contentId),
        names: snapshot.map((item) => ({
          id: receipts.get(item.key)!.contentId,
          name: item.file.name,
        })),
        keys: snapshot.map((item) => item.key),
        revision: inputRevision,
        api,
      }
    } finally {
      if (job === active) {
        job = undefined
        setUploading(false)
      }
    }
  }
  return {
    selected,
    missing,
    revision,
    uploading,
    hydrate,
    add,
    remove,
    draftRefs,
    count,
    snapshot,
    restore,
    stage,
    consume,
  }
}
