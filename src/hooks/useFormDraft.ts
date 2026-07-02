import { createSignal } from "solid-js"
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
  debounceMs?: number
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
  let disposed = false

  // Serialize writes: the first create must land (yielding an id) before any
  // follow-up update targets it, so chain rather than fire in parallel.
  let chain: Promise<void> = Promise.resolve()

  const persist = async (spec: TSpec) => {
    if (disposed) return
    const userId = user()?.uid
    if (!userId) return
    setSaving(true)
    try {
      const body = { ...spec, status: "draft" } as TSpec
      const id = draftId()
      if (id) {
        await cfg.update(userId, id, body)
      } else {
        const res = await cfg.create(userId, body)
        if (res.ok) {
          setDraftId(res.ok.id)
          cfg.onDraftCreated?.(res.ok.id)
        }
      }
    } finally {
      setSaving(false)
    }
  }

  const debounced = debounce((spec: TSpec) => {
    chain = chain
      .then(() => persist(spec))
      .catch((e) => console.error("draft autosave failed:", e))
    return chain
  }, cfg.debounceMs ?? 800)

  return {
    autosave: (spec) => {
      if (disposed) return
      void debounced(spec)
    },
    draftId,
    setDraftId,
    saving,
    stop: async () => {
      disposed = true
      await chain
      return draftId()
    },
    resume: () => {
      disposed = false
    },
  }
}
