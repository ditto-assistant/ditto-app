import { useSearchParams } from "@solidjs/router"
import { createEffect, createSignal, untrack } from "solid-js"

/**
 * useDraftFormRoute bridges an open create/edit form with a URL search param so a
 * page refresh (or a shared link, or browser back/forward) reopens the same form.
 *
 * The param carries either the literal "new" (a brand-new, not-yet-saved form) or
 * a specific entity id (resume that draft). The tricky part is autosave: a new
 * form starts as "new", and the first autosave creates a draft row with a real
 * id. We reflect that id into the URL via `reflectCreatedId` WITHOUT tearing down
 * the live form — the in-memory session stays "new" for its whole lifetime, so
 * the form never remounts and loses in-progress edits.
 *
 * The session signal (`target`) — not the URL — is the source of truth for what's
 * mounted. The URL only drives the session on a cold load / navigation, and only
 * when a session isn't already open. This mirrors ViewUrlSync's converging
 * two-writer pattern, scoped to one form.
 */
export interface DraftFormRoute<T> {
  /** Open-form session: an entity to resume, "new", or null (closed). */
  target: () => T | "new" | null
  /** True when the URL asks for a form (so the surface shows the form area). */
  hasRoute: () => boolean
  /**
   * True when the URL names a specific entity we haven't resolved yet (the list
   * is still loading). Lets the surface show a spinner instead of a blank form on
   * a cold refresh straight into a draft.
   */
  isResolving: () => boolean
  /** Open a blank new-entity form. */
  openNew: () => void
  /** Open the form to resume/edit a specific entity. */
  openExisting: (entity: T) => void
  /** Close the form and drop the URL param. */
  close: () => void
  /**
   * Reflect a freshly-created draft's id into the URL without disturbing the open
   * session, so a refresh reopens this same in-progress form.
   */
  reflectCreatedId: (id: string) => void
}

export function useDraftFormRoute<T extends { id: string }>(opts: {
  /** URL search-param key carrying the open-form id ("new" | <entityId>). */
  paramKey: string
  /** Other selection params to clear when the form opens (detail/run views). */
  clearParams?: string[]
  /** Look an entity up in the currently-loaded list. Read reactively. */
  find: (id: string) => T | undefined
  /**
   * True once the list has finished loading (success or error). When set and a
   * URL id can't be found, the stale param is dropped so a deleted/invalid draft
   * link falls back to the list instead of spinning forever. Read reactively.
   */
  listReady?: () => boolean
}): DraftFormRoute<T> {
  const [params, setParams] = useSearchParams()
  // Discriminated session so the entity type T never has to unify with the "new"
  // string literal (keeps the generic clean for any T, including string ids).
  type Session = { kind: "new" } | { kind: "existing"; entity: T }
  const [session, setSession] = createSignal<Session | null>(null)

  const paramVal = () => {
    const v = params[opts.paramKey]
    return typeof v === "string" && v ? v : null
  }

  const writeParam = (val: string | undefined) => {
    const patch: Record<string, string | undefined> = { [opts.paramKey]: val }
    if (val !== undefined) {
      for (const k of opts.clearParams ?? []) patch[k] = undefined
    }
    setParams(patch, { replace: true })
  }

  const openNew = () => {
    setSession({ kind: "new" })
    writeParam("new")
  }
  const openExisting = (entity: T) => {
    setSession({ kind: "existing", entity })
    writeParam(entity.id)
  }
  const close = () => {
    setSession(null)
    writeParam(undefined)
  }
  const reflectCreatedId = (id: string) => {
    // Keep the session as-is ("new"); only swap the URL so a refresh resumes it.
    setParams({ [opts.paramKey]: id }, { replace: true })
  }

  // URL -> session. Fires on cold load and browser back/forward. Tracks the param
  // and (for a specific id) the loaded list via find(), so a deep link into a
  // draft opens as soon as the list resolves. Never disturbs an already-open
  // session — critically, a "new" session whose URL just gained its created id.
  createEffect(
    () => {
      const val = paramVal()
      return {
        val,
        found: val && val !== "new" ? opts.find(val) : undefined,
        ready: opts.listReady?.(),
      }
    },
    ({ val, found, ready }) => {
      const cur = untrack(session)
      if (val === null) {
        if (cur !== null) setSession(null)
        return
      }
      if (val === "new") {
        if (cur?.kind !== "new") setSession({ kind: "new" })
        return
      }
      // A specific entity id.
      if (cur?.kind === "new") return // active new-session that just earned this id
      if (cur?.kind === "existing" && cur.entity.id === val) return // already open
      if (found) {
        setSession({ kind: "existing", entity: found })
      } else if (ready) {
        // Stale/invalid id (deleted draft, bad link) — drop it and show the list.
        writeParam(undefined)
      }
      // else: list still loading — this effect re-runs when find()'s source updates.
    }
  )

  const target = (): T | "new" | null => {
    const s = session()
    if (!s) return null
    return s.kind === "new" ? "new" : s.entity
  }

  const isResolving = () =>
    paramVal() !== null && paramVal() !== "new" && session() === null

  return {
    target,
    hasRoute: () => paramVal() !== null,
    isResolving,
    openNew,
    openExisting,
    close,
    reflectCreatedId,
  }
}
