import { forgetTodoDrafts } from "@/lib/todoDrafts"

/** In-memory drafts for surfaces without a server thread, scoped to a signed-in account. */
type Surface = "code" | "temporary"

const states: Record<
  Surface,
  { owner: string | null; initialized: boolean; drafts: Map<string, string> }
> = {
  code: { owner: null, initialized: false, drafts: new Map() },
  temporary: { owner: null, initialized: false, drafts: new Map() },
}

export function scopeSurfaceDraft(
  surface: Surface,
  uid: string,
  current: string
) {
  const state = states[surface]
  if (!state.initialized) {
    state.initialized = true
    state.owner = uid || null
    return { changed: false, text: current }
  }
  const owner = uid || null
  if (state.owner === owner) return { changed: false, text: current }
  if (state.owner) state.drafts.set(state.owner, current)
  state.owner = owner
  return { changed: true, text: owner ? (state.drafts.get(owner) ?? "") : "" }
}

/** Called when a saved account is removed or its session is signed out. */
export function forgetSurfaceDrafts(uid: string) {
  if (!uid) return
  forgetTodoDrafts(uid)
  for (const state of Object.values(states)) {
    state.drafts.delete(uid)
    if (state.owner === uid) state.owner = null
  }
}
