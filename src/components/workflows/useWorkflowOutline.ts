import { type Accessor, createEffect, createMemo, createSignal } from "solid-js"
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
  /**
   * The outline shown is the one that came with the draft (or the saved plan)
   * and the steps are still the ones it was written for. False once a step is
   * changed by hand: the outline is then a reading of the steps, and the plan
   * no longer says what the workflow does.
   */
  fromPlan: Accessor<boolean>
  /**
   * There are steps, and their first outline is still on its way: nothing to
   * show yet, and nothing has said there won't be.
   */
  pending: Accessor<boolean>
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
  // The steps whose reading failed: nothing shown would be about them.
  const [unread, setUnread] = createSignal("")

  // An outline belongs to the person it was read or drafted for.
  let previousUID = opts.userId()
  createEffect(opts.userId, () => {
    if (previousUID === opts.userId()) return
    previousUID = opts.userId()
    setRead(null)
    setUnread("")
    setAdopted(null)
  })
  createEffect(
    // The user id too: steps can be in the editor before the person is known.
    () => [key(), opts.userId()] as const,
    ([k, uid]) => {
      const w = workflow()
      if (!w || !uid) return
      const abort = new AbortController()
      const timer = setTimeout(() => {
        // A draft's own outline may have arrived while the steps settled.
        if (adopted()?.key === k) return
        void outlineRecipe(uid, w, { signal: abort.signal }).then((res) => {
          if (abort.signal.aborted) return
          if (res.ok) setRead({ key: k, blocks: res.ok })
          // An outline of other steps would say something untrue, and the
          // step list (which unfolds when there is no outline) says it right.
          else setUnread(k)
        })
      }, SETTLE_MS)
      return () => {
        clearTimeout(timer)
        abort.abort()
      }
    }
  )

  const blocks = () => {
    const planned = opts.planned()
    if (planned.length > 0) return planned
    const k = key()
    if (!k) return []
    const a = adopted()
    if (a?.key === k) return a.blocks
    const r = read()
    if (r?.key === k) return r.blocks
    if (unread() === k) return []
    // While the new reading is on its way the last outline stays up, so the
    // page does not jump on every keystroke. It is never shown as the plan's
    // (see fromPlan), and it goes if the reading fails.
    return r?.blocks ?? a?.blocks ?? []
  }

  return {
    blocks,
    pending: () =>
      !!key() && blocks().length === 0 && read() === null && unread() === "",
    fromPlan: () =>
      opts.planned().length === 0 && !!key() && adopted()?.key === key(),
    adopt: (b) => {
      const k = key()
      if (k && b.length > 0) setAdopted({ key: k, blocks: b })
    },
  }
}
