import { useMutation } from "@tanstack/solid-query"
import {
  type Accessor,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from "solid-js"
import {
  isRehearsalUnavailable,
  type RecipeRehearsal,
  recipeRehearsalPath,
  RecipeRehearsalSchema,
  startRecipeRehearsal,
  type StartRehearsalRequest,
} from "@/api/recipeRehearsals"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** How often a try in progress is asked about. */
export const REHEARSAL_POLL_MS = 1_500

/**
 * Where a try stands:
 * - `idle`: never tried (or the person's account changed);
 * - `trying`: started, not settled;
 * - `done`: settled; `result()` has the outcome;
 * - `error`: couldn't start or follow it (not the workflow's fault);
 * - `unavailable`: trying is switched off; render nothing about it.
 */
export type RehearsalPhase =
  | "idle"
  | "trying"
  | "done"
  | "error"
  | "unavailable"

export interface WorkflowRehearsal {
  phase: Accessor<RehearsalPhase>
  /** The settled try, once there is one. */
  result: Accessor<RecipeRehearsal | undefined>
  /** The key of the draft that was tried (see `start`). */
  triedKey: Accessor<string | null>
  /**
   * Try a draft once. `key` identifies what was tried, so the editor can tell
   * whether the draft changed since; a new try replaces the last one.
   */
  start: (req: StartRehearsalRequest, key: string) => void
  /** Mark the current result as being for `key` (a repair was applied). */
  adopt: (key: string) => void
}

/**
 * Try a workflow draft once before it is saved, and follow the try until it
 * settles. Never automatic by itself: the editor decides when to start (once
 * on open for a draft from a chat, otherwise only when asked).
 *
 * The poll is a query, read untracked behind `dataUpdatedAt` so no reader can
 * suspend a boundary; it stops once the try settles.
 */
export function useWorkflowRehearsal(): WorkflowRehearsal {
  const { user } = useAuth()
  const [rehearsalId, setRehearsalId] = createSignal<string | null>(null)
  const [triedKey, setTriedKey] = createSignal<string | null>(null)
  const [startFailed, setStartFailed] = createSignal<
    "error" | "unavailable" | null
  >(null)
  const [owner, setOwner] = createSignal<string | undefined>(undefined)
  let disposed = false
  let attempt = 0
  onCleanup(() => {
    disposed = true
  })

  const startMutation = useMutation(() => ({
    mutationFn: async (vars: { uid: string; req: StartRehearsalRequest }) => {
      const res = await startRecipeRehearsal(vars.uid, vars.req)
      if (res.err) throw res.err
      return res.ok
    },
  }))

  const poll = useDittoQuery({
    queryKey: () => ["recipe-rehearsal", rehearsalId() ?? ""],
    url: (uid) => recipeRehearsalPath(uid, rehearsalId() ?? ""),
    schema: RecipeRehearsalSchema,
    enabled: () => !!rehearsalId() && owner() === user()?.uid,
    // A settled try never changes; a running one is asked about again.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
    refetchInterval: (q) =>
      !q.state.data || q.state.data.status === "running"
        ? REHEARSAL_POLL_MS
        : false,
  })

  // The latest answer for the current try. Read untracked behind
  // dataUpdatedAt: never a suspending read, whatever boundary is nearest.
  const latest = createMemo((): RecipeRehearsal | undefined => {
    if (!rehearsalId() || owner() !== user()?.uid) return undefined
    void poll.dataUpdatedAt
    if (!poll.isSuccess) return undefined
    const data = untrack(() => poll.data)
    return data && data.id === rehearsalId() ? data : undefined
  })

  const phase = createMemo((): RehearsalPhase => {
    if (owner() !== user()?.uid) return "idle"
    const failed = startFailed()
    if (failed) return failed
    if (!rehearsalId()) return startMutation.isPending ? "trying" : "idle"
    if (poll.isError)
      return isRehearsalUnavailable(poll.error) ? "unavailable" : "error"
    const r = latest()
    return r && r.status !== "running" ? "done" : "trying"
  })

  const result = () => (phase() === "done" ? latest() : undefined)

  const start = (req: StartRehearsalRequest, key: string) => {
    const uid = user()?.uid
    if (!uid || phase() === "unavailable") return
    const mine = ++attempt
    setOwner(uid)
    setStartFailed(null)
    setRehearsalId(null)
    setTriedKey(key)
    startMutation.mutate(
      { uid, req },
      {
        onSuccess: (ok) => {
          if (disposed || mine !== attempt || user()?.uid !== uid) return
          setRehearsalId(ok.rehearsalId)
        },
        onError: (err) => {
          if (disposed || mine !== attempt) return
          setStartFailed(isRehearsalUnavailable(err) ? "unavailable" : "error")
        },
      }
    )
  }

  return {
    phase,
    result,
    triedKey,
    start,
    adopt: (key) => setTriedKey(key),
  }
}
