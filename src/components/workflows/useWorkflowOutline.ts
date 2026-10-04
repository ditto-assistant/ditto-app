import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
} from "solid-js"
import {
  type OutlineBlock,
  outlineRecipe,
  type RecipeWriteSpec,
} from "@/api/recipes"
import { currentForChange, specHasContent } from "./describeFollowUp"

type Keyed = { key: string; blocks: OutlineBlock[] }

/** How long the steps must sit still before their outline is asked for. */
const SETTLE_MS = 500

/**
 * The outline of the workflow in the editor (see WorkflowOutline).
 *
 * It has three sources, in this order:
 * 1. while Ditto is building, the outline of the plan (`planned`);
 * 2. the outline that came with the draft Ditto just wrote (`adopt`), for as
 *    long as the steps are still the ones it wrote;
 * 3. otherwise the server's reading of the steps as they are now: a saved
 *    workflow, or one changed by hand. That call uses no model.
 *
 * A step's id and model never change what the outline says, so they are left
 * out of what counts as "the same steps".
 */
export function useWorkflowOutline(opts: {
  userId: Accessor<string | undefined>
  spec: Accessor<RecipeWriteSpec | null>
  planned: Accessor<OutlineBlock[]>
}): {
  blocks: Accessor<OutlineBlock[]>
  /** Take the outline that came with a draft now in the editor. */
  adopt: (blocks: OutlineBlock[]) => void
} {
  const workflow = createMemo(() => {
    const spec = opts.spec()
    if (!spec || !specHasContent(spec)) return null
    const { steps, edges } = currentForChange(spec).current as {
      steps: unknown[]
      edges: unknown[]
    }
    return { key: JSON.stringify([steps, edges]), steps, edges }
  })
  const key = () => workflow()?.key ?? ""
  const [adopted, setAdopted] = createSignal<Keyed | null>(null)
  const [read, setRead] = createSignal<Keyed | null>(null)

  createEffect(
    on(key, (k) => {
      const w = workflow()
      const uid = opts.userId()
      if (!w || !uid || adopted()?.key === k || read()?.key === k) return
      const abort = new AbortController()
      const timer = setTimeout(() => {
        // A draft's own outline may have arrived while the steps settled.
        if (adopted()?.key === k) return
        void outlineRecipe(uid, w, { signal: abort.signal }).then((res) => {
          // A failed read leaves the last outline in place: it is a reading
          // aid, and the steps themselves are still on the page.
          if (res.ok && !abort.signal.aborted)
            setRead({ key: k, blocks: res.ok })
        })
      }, SETTLE_MS)
      onCleanup(() => {
        clearTimeout(timer)
        abort.abort()
      })
    })
  )

  const blocks = () => {
    const planned = opts.planned()
    if (planned.length > 0) return planned
    const k = key()
    if (!k) return []
    const a = adopted()
    if (a?.key === k) return a.blocks
    // Between a hand edit and the new reading, the last reading stays up.
    return read()?.blocks ?? a?.blocks ?? []
  }

  return {
    blocks,
    adopt: (b) => {
      const k = key()
      if (k && b.length > 0) setAdopted({ key: k, blocks: b })
    },
  }
}
