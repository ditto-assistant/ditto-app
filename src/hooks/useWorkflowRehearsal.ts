import { queryData } from "@/lib/queryData"
import { useMutation } from "@tanstack/solid-query"
import {
  type Accessor,
  createMemo,
  createSignal,
  flush,
  onCleanup,
  untrack,
} from "solid-js"
import {
  isRehearsalBusy,
  isRehearsalDailyLimit,
  isRehearsalPollRetryable,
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
 * How long the editor waits on a try before it stops asking. The backend
 * caps a try at 90 seconds of work; anything past two minutes is stuck in a
 * queue or lost, and the person shouldn't be left watching a spinner.
 */
export const REHEARSAL_TIMEOUT_MS = 120_000

/**
 * Where a try stands:
 * - `idle`: never tried (or the person's account changed);
 * - `trying`: started, not settled;
 * - `done`: settled; `result()` has the outcome;
 * - `error`: couldn't start or follow it (not the workflow's fault);
 * - `limit`: today's tries are used up (the workflow can still be created);
 * - `busy`: two tries are already running;
 * - `timeout`: the editor stopped waiting after REHEARSAL_TIMEOUT_MS;
 * - `unavailable`: trying is switched off; render nothing about it.
 */
export type RehearsalPhase =
  | "idle"
  | "trying"
  | "done"
  | "error"
  | "limit"
  | "busy"
  | "timeout"
  | "unavailable"

type StartFailure = Extract<
  RehearsalPhase,
  "error" | "limit" | "busy" | "timeout" | "unavailable"
>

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
  /**
   * Stop following the try in progress and go back to idle. The try itself
   * can't be recalled (it holds back every send and post anyway); the editor
   * simply stops asking about it.
   */
  cancel: () => void
}

/**
 * Try a workflow draft once before it is saved, and follow the try until it
 * settles, is cancelled, or has taken too long. Never automatic: a try runs
 * real reads on a workflow nobody has agreed to yet, so `start` is only ever
 * called from a tap ("Try it once", "Try again").
 *
 * The poll is a query, read untracked behind `dataUpdatedAt` so no reader can
 * suspend a boundary; it stops once the try settles.
 */
export function useWorkflowRehearsal(): WorkflowRehearsal {
  const { user } = useAuth()
  const [rehearsalId, setRehearsalId] = createSignal<string | null>(null)
  const [triedKey, setTriedKey] = createSignal<string | null>(null)
  const [startFailed, setStartFailed] = createSignal<StartFailure | null>(null)
  const [owner, setOwner] = createSignal<string | undefined>(undefined)
  // The start request is in flight. A signal of its own, not the mutation's
  // isPending: a cancelled start must read as idle while its request finishes.
  const [starting, setStarting] = createSignal(false)
  let disposed = false
  let attempt = 0
  let deadline: ReturnType<typeof setTimeout> | undefined
  const clearDeadline = () => {
    if (deadline !== undefined) clearTimeout(deadline)
    deadline = undefined
  }
  onCleanup(() => {
    disposed = true
    clearDeadline()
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
    // A poll that failed for good (the try is gone, trying is switched off)
    // stops the asking. One that may pass next time (network, 5xx) is asked
    // again, so a blip does not lose a try that is still running; the deadline
    // below ends it if the failures go on.
    refetchInterval: (q) =>
      (q.state.status === "error" &&
        !isRehearsalPollRetryable(q.state.error)) ||
      (q.state.data && q.state.data.status !== "running")
        ? false
        : REHEARSAL_POLL_MS,
  })

  // The latest answer for the current try. Read untracked behind
  // dataUpdatedAt: never a suspending read, whatever boundary is nearest.
  const latest = createMemo((): RecipeRehearsal | undefined => {
    if (!rehearsalId() || owner() !== user()?.uid) return undefined
    void poll.dataUpdatedAt
    if (!poll.isSuccess) return undefined
    const data = untrack(() => queryData(poll))
    return data && data.id === rehearsalId() ? data : undefined
  })

  const phase = createMemo((): RehearsalPhase => {
    if (owner() !== user()?.uid) return "idle"
    const failed = startFailed()
    if (failed) return failed
    if (!rehearsalId()) return starting() ? "trying" : "idle"
    // A poll that failed but is being asked again is still a try in
    // progress; only a final failure is shown as one.
    if (poll.isError && !isRehearsalPollRetryable(poll.error))
      return isRehearsalUnavailable(poll.error) ? "unavailable" : "error"
    const r = latest()
    return r && r.status !== "running" ? "done" : "trying"
  })

  // Clearing the id disables the poll: nothing more is asked about that try.
  const stopFollowing = () => {
    attempt += 1
    clearDeadline()
    setStarting(false)
    setRehearsalId(null)
  }

  const result = () => (phase() === "done" ? latest() : undefined)

  const start = (req: StartRehearsalRequest, key: string) => {
    const uid = user()?.uid
    if (!uid || phase() === "unavailable") return
    stopFollowing()
    const mine = attempt
    setOwner(uid)
    setStartFailed(null)
    setTriedKey(key)
    setStarting(true)
    deadline = setTimeout(() => {
      if (disposed || mine !== attempt || untrack(phase) !== "trying") return
      stopFollowing()
      setStartFailed("timeout")
    }, REHEARSAL_TIMEOUT_MS)
    flush()
    void startMutation.mutate({ uid, req }).then(
      (ok) => {
        if (disposed || mine !== attempt) return
        // The start has answered whoever is signed in now, so nothing is
        // left "starting" for the account that asked to come back to.
        setStarting(false)
        if (user()?.uid !== uid) return
        setRehearsalId(ok.rehearsalId)
      },
      (err: unknown) => {
        if (disposed || mine !== attempt) return
        clearDeadline()
        setStarting(false)
        setStartFailed(
          isRehearsalDailyLimit(err)
            ? "limit"
            : isRehearsalBusy(err)
              ? "busy"
              : isRehearsalUnavailable(err)
                ? "unavailable"
                : "error"
        )
      }
    )
  }

  return {
    phase,
    result,
    triedKey,
    start,
    adopt: (key) => setTriedKey(key),
    cancel: () => {
      if (untrack(phase) !== "trying") return
      stopFollowing()
      setStartFailed(null)
      setTriedKey(null)
    },
  }
}
