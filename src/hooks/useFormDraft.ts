import { createEffect, createSignal, onCleanup } from "solid-js"
import { debounce } from "perfect-debounce"
import { useAuth } from "@/hooks/useAuth"
import type { Result } from "@/types/common"

// A write spec that carries the draft/active lifecycle flag.
interface DraftSpec {
  status?: "draft" | "active"
}

interface FormDraftConfig<
  TSpec extends DraftSpec,
  TEntity extends { id: string },
> {
  // Create a new draft row (status:'draft'); returns the created entity so we
  // learn its id.
  create: (userId: string, spec: TSpec) => Promise<Result<TEntity>>
  // Update the existing draft row by id.
  update: (userId: string, id: string, spec: TSpec) => Promise<Result<TEntity>>
  // Called once, the moment the first autosave creates the draft row and we learn
  // its id. Lets the caller reflect that id into the URL so a refresh resumes the
  // same in-progress form.
  onDraftCreated?: (id: string) => void
  // Called after the form closes with the row still a draft, if autosave changed
  // it since it was created, and again if a write still in flight lands later.
  // Lets the caller refresh lists that show the draft without a list request per
  // autosave. Not called after stop(): what promotes the row refreshes the lists
  // itself.
  onDraftLeft?: () => void
  debounceMs?: number
  // Upper bound on how long autosave will hold a pending change while the user
  // keeps typing without pausing. The trailing debounce alone never fires during
  // continuous typing (each keystroke resets it), so a long uninterrupted edit
  // (e.g. a multi-sentence goal) would sit unsaved; this forces a save at least
  // every maxWaitMs. Set 0 to disable.
  maxWaitMs?: number
}

export interface FormDraft<TSpec> {
  /** Debounced autosave of the current form state as a draft. */
  autosave: (spec: TSpec) => void
  /** The persisted draft row id, once autosave has created (or restored) it. */
  draftId: () => string | null
  /** Seed the id when a draft was restored on mount. */
  setDraftId: (id: string | null) => void
  /** True while a draft save request is in flight. */
  saving: () => boolean
  /** Changes not yet persisted, including a failed draft write. */
  pending: () => boolean
  /**
   * The last autosave failure message, or null when the most recent save
   * succeeded. Surfaced so the form can warn the user their progress isn't being
   * persisted instead of failing silently.
   */
  lastError: () => string | null
  /**
   * What the server answered the last failed save with, so the form can tell a
   * refusal (a plan limit) from a failure worth retrying. Null when the last
   * save landed or never reached the server.
   */
  lastRefusal: () => Error | null
  /**
   * Immediately persist any pending edit instead of waiting out the debounce.
   * Called when the user leaves a field (focus-out) so autosave doesn't hinge on
   * the trailing debounce firing. No-op when nothing is pending.
   */
  flush: () => Promise<void>
  /**
   * Freeze autosave, wait for any in-flight save to settle, and return the final
   * draft id. Called at submit time so the caller can promote that exact row
   * (draft → active) without racing a mid-flight create. After stop(), pending
   * autosaves are no-ops until resume().
   */
  stop: () => Promise<string | null>
  /** Re-enable autosave (e.g. after a failed submit). */
  resume: () => void
}

/**
 * useFormDraft manages first-class draft autosave for a long form (create mode).
 * The form calls autosave() whenever its state changes; the first save creates a
 * status:'draft' row and remembers its id, subsequent saves update it. On submit
 * the caller stop()s to get the id and promotes that same row to active, so the
 * draft literally becomes the entity — no orphaned rows, no duplicates.
 *
 * Mirrors the debounced-server-draft pattern of usePromptStorage.
 */
export function useFormDraft<
  TSpec extends DraftSpec,
  TEntity extends { id: string },
>(cfg: FormDraftConfig<TSpec, TEntity>): FormDraft<TSpec> {
  const { user } = useAuth()
  const [draftId, setDraftId] = createSignal<string | null>(null)
  const [saving, setSaving] = createSignal(false)
  const [pending, setPending] = createSignal(false)
  // Last autosave failure — null while saves are landing. Never let a failed
  // draft save pass silently; the form surfaces this so the user knows their
  // in-progress work isn't being persisted.
  const [lastError, setLastError] = createSignal<string | null>(null)
  const [lastRefusal, setLastRefusal] = createSignal<Error | null>(null)
  let disposed = false
  let stopped = false
  let revision = 0
  let scopeVersion = 0
  let scopeUserID = user()?.uid
  let scopeInvalidated = false
  createEffect(
    () => user()?.uid,
    (nextUserID) => {
      if (nextUserID !== scopeUserID) {
        scopeVersion++
        scopeUserID = nextUserID
        scopeInvalidated = true
        stopped = true
        setDraftId(null)
        setLastRefusal(null)
      }
    }
  )
  interface PendingWrite {
    spec: TSpec
    userId: string | undefined
    scope: number
    revision: number
  }

  // Serialize writes: the first create must land (yielding an id) before any
  // follow-up update targets it, so chain rather than fire in parallel.
  let chain: Promise<void> = Promise.resolve()

  // Max-wait backstop: forces a save during long uninterrupted typing that never
  // lets the trailing debounce fire. Armed on the first pending change, cleared
  // whenever a save actually runs.
  const maxWaitMs = cfg.maxWaitMs ?? 4000
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null
  const clearMaxWait = () => {
    if (maxWaitTimer) {
      clearTimeout(maxWaitTimer)
      maxWaitTimer = null
    }
  }

  // The row was updated since it was created, so lists show an older version.
  let changedSinceCreate = false
  // Out of the teardown (or the write) that noticed it.
  const reportLeft = () => queueMicrotask(() => cfg.onDraftLeft?.())

  // On unmount, cancel the max-wait backstop and disable further saves so a
  // trailing debounced/max-wait timer can't fire persist() after teardown.
  onCleanup(() => {
    clearMaxWait()
    disposed = true
    if (changedSinceCreate && !stopped) reportLeft()
  })

  const persist = async (write: PendingWrite) => {
    if (disposed) return
    const { spec, userId } = write
    const currentScope = () =>
      !disposed && write.scope === scopeVersion && userId === user()?.uid
    if (!userId || !currentScope()) {
      setLastError("Your account changed. Reopen the workflow before saving.")
      return
    }
    setSaving(true)
    try {
      const body = { ...spec, status: "draft" } as TSpec
      const id = draftId()
      // Check the Result: a failed create/update returns { err } rather than
      // throwing, so discarding it here would drop the draft silently.
      const res = id
        ? await cfg.update(userId, id, body)
        : await cfg.create(userId, body)
      if (id && !res.err) {
        // A write that lands after the form closed has missed its refresh.
        if (disposed && !stopped && userId === user()?.uid) reportLeft()
        changedSinceCreate = true
      }
      if (!currentScope()) return
      setLastRefusal(res.err ?? null)
      if (res.err) {
        setLastError(res.err.message || "Couldn't save your draft.")
        return
      }
      setLastError(null)
      if (write.revision === revision) setPending(false)
      if (!id && res.ok) {
        setDraftId(res.ok.id)
        cfg.onDraftCreated?.(res.ok.id)
      }
    } catch (e) {
      if (currentScope()) {
        setLastRefusal(null)
        setLastError(
          e instanceof Error ? e.message : "Couldn't save your draft."
        )
      }
    } finally {
      setSaving(false)
    }
  }

  const debounced = debounce((write: PendingWrite) => {
    clearMaxWait()
    chain = chain
      .then(() => persist(write))
      .catch((e) => console.error("draft autosave failed:", e))
    // Not returned: the debounce would hold edits made during this write out
    // of reach of flush() and stop(). `chain` already keeps writes in order.
  }, cfg.debounceMs ?? 800)

  const scheduleMaxWait = () => {
    if (maxWaitMs <= 0 || maxWaitTimer) return
    maxWaitTimer = setTimeout(() => {
      maxWaitTimer = null
      if (debounced.isPending()) void debounced.flush()
    }, maxWaitMs)
  }

  const flush = async () => {
    clearMaxWait()
    if (debounced.isPending()) await debounced.flush()
    await chain
  }

  return {
    autosave: (spec) => {
      if (disposed || stopped || user()?.uid !== scopeUserID) return
      setPending(true)
      scheduleMaxWait()
      void debounced({
        spec,
        userId: user()?.uid,
        scope: scopeVersion,
        revision: ++revision,
      })
    },
    draftId,
    setDraftId,
    saving,
    pending,
    lastError,
    lastRefusal,
    flush,
    stop: async () => {
      const stopScope = scopeVersion
      const stopUserID = user()?.uid
      stopped = true
      clearMaxWait()
      // Flush any pending edit so submit promotes the very latest content, not
      // a stale debounced snapshot.
      if (debounced.isPending()) {
        try {
          await debounced.flush()
        } catch {
          // create/update errors are surfaced by the mutation on submit
        }
      }
      await chain
      // Legacy form callers promote the returned id immediately. Reject rather
      // than returning null when their original owner disappeared during the
      // drain, or they could create an active row in the next account.
      if (
        disposed ||
        scopeInvalidated ||
        stopScope !== scopeVersion ||
        stopUserID !== user()?.uid
      )
        throw new Error(
          "This form is no longer active. Reopen it before saving."
        )
      return draftId()
    },
    resume: () => {
      if (!disposed && !scopeInvalidated) stopped = false
    },
  }
}
