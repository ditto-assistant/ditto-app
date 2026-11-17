import { useMutation } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  flush,
  onCleanup,
} from "solid-js"
import {
  getHomeChatSession,
  newHomeChatId,
  putHomeChatTurn,
} from "@/api/homeChatSession"
import { requestHomeData } from "@/api/homeData"
import { searchHomeMemories } from "@/api/homeMemorySearch"
import { type HomeQueryProgress, requestHomePanels } from "@/api/homePanels"
import { getAPIBaseURL } from "@/firebaseConfig"
import { msg, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import {
  type HomeMessage,
  type HomePanelsResult,
  HomePanelsValidationError,
  type HomeSource,
  HomeSourcesSchema,
} from "@/lib/homePanels"
import {
  clearHomeSession,
  HOME_TURN_LIMIT,
  homeSessionKey,
  type HomeSessionRecipes,
  homeTurnView,
  pruneHomeSessions,
  readHomeSession,
  type RestoredHomeSession,
  type RestoredHomeTurn,
  restoreHomeTurnView,
  writeHomeSession,
} from "@/lib/homeSession"

/**
 * One question asked on Home and what came back (DITTO-2801). The thread keeps
 * the last HOME_TURN_LIMIT of them; only answered (`done`) turns are saved.
 */
export interface HomeTurn {
  id: string
  question: string
  /** The cards Ditto chose. Null until the turn is answered. */
  result: HomePanelsResult | null
  status: "pending" | "done" | "error" | "stopped"
}

/** The latest answered turn's result: what a follow-up refines. */
function latestResult(turns: readonly HomeTurn[]): HomePanelsResult | null {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]
    if (turn.status === "done" && turn.result) return turn.result
  }
  return null
}

/** How long a failure waits before forgetting its question (see pendingClear). */
const FAILURE_SETTLE_MS = 1_500

interface HomeState {
  identity: string
  /**
   * The main agent's Home session (DITTO-2915). Every answered turn is
   * recorded in the main agent's thread under this id; a reset starts a new
   * one. Carried into another agent as context by id, never as text.
   */
  sessionId: string
  busy: boolean
  progress: HomeQueryProgress | null
  error: string | null
  messages: HomeMessage[]
  /** The thread, oldest first. */
  turns: HomeTurn[]
  /** Brought back from storage (a reload or a return to Home), not asked now. */
  restored: boolean
  /** A question a reload cut off. The composer offers it again; never re-sent. */
  interrupted: string | null
  /**
   * Restored turns' evidence recipes, by turn id. Kept while the turn is in
   * the thread so a write before its evidence returns cannot erase them.
   */
  recipes: Record<string, HomeSessionRecipes>
}

/**
 * Plans Home views from read-only sources. The thread of questions and answers
 * is a "home chat" session in the main agent's own thread (DITTO-2915): each
 * answered turn is written there, and a Home with nothing cached on this
 * device brings the session back from it. The device keeps a copy
 * (src/lib/homeSession.ts) so a reload shows the thread at once and an
 * interrupted question survives (DITTO-2146); the evidence behind each answer
 * is fetched again, never stored.
 */
export function useHomePanels(options: {
  scopeKey: Accessor<string>
  user: Accessor<User | null>
  sources: Accessor<HomeSource[]>
  graphId?: Accessor<string>
  timezone?: Accessor<string>
}): {
  busy: Accessor<boolean>
  progress: Accessor<HomeQueryProgress | null>
  error: Accessor<string | null>
  messages: Accessor<HomeMessage[]>
  /** Every turn in the thread, oldest first. */
  turns: Accessor<HomeTurn[]>
  /** The latest answered turn's result. */
  result: Accessor<HomePanelsResult | null>
  restored: Accessor<boolean>
  interrupted: Accessor<string | null>
  /** The main agent's Home session, once a turn has been asked or restored. */
  sessionId: Accessor<string | null>
  submit: (text: string) => Promise<HomePanelsResult | null>
  stop: () => void
  reset: () => void
} {
  const t = useT()
  // Recent items can refresh while a request is running. Only identity/scope
  // changes invalidate it; requestHomePanels validates its captured snapshot.
  const contextIdentity = createMemo(() =>
    JSON.stringify([
      options.scopeKey(),
      options.user()?.uid ?? null,
      options.graphId?.() ?? "",
      options.timezone?.() ?? "",
    ])
  )
  // The development backend selector is not a signal; sample it at every guard.
  const identity = () => JSON.stringify([contextIdentity(), getAPIBaseURL()])
  let restoreController: AbortController | null = null
  // Storage is keyed by the principal explicitly, whatever the caller's scope
  // looks like, so one account can never read another's saved Home.
  // The whole request context is in the key: an answer (or an interrupted
  // question) belongs to the graph and timezone it was asked in.
  const sessionScope = () => {
    const uid = options.user()?.uid
    return uid
      ? JSON.stringify([
          uid,
          options.scopeKey(),
          options.graphId?.() ?? "",
          options.timezone?.() ?? "",
        ])
      : null
  }

  const interruptedMessage = () =>
    t(
      msg(
        "Ditto didn't finish answering before you left. Your question is back in the box; send it again when you're ready."
      )
    )

  /** The saved session for the CURRENT identity, as a state. Null if none. */
  const restoreState = (): {
    state: HomeState
    saved: RestoredHomeSession
  } | null => {
    const uid = options.user()?.uid
    if (!uid) return null
    pruneHomeSessions(uid, { keepKey: homeSessionKey(sessionScope()!) })
    const saved = readHomeSession(sessionScope()!, {
      backend: getAPIBaseURL(),
    })
    if (!saved || (!saved.turns.length && !saved.interrupted)) return null
    return { saved, state: restoredState(saved) }
  }

  /** A saved session, from this device or the main agent, as a state. */
  const restoredState = (
    saved: RestoredHomeSession,
    forIdentity: string = identity()
  ): HomeState => ({
    identity: forIdentity,
    sessionId: saved.sessionId ?? newHomeChatId(),
    busy: false,
    progress: null,
    error: saved.interrupted ? interruptedMessage() : null,
    messages: saved.messages,
    turns: saved.turns.map((turn) => ({
      id: turn.id,
      question: turn.question,
      result: turn.result,
      status: "done",
    })),
    restored: true,
    interrupted: saved.interrupted,
    recipes: Object.fromEntries(
      saved.turns.map((turn) => [
        turn.id,
        {
          dataRecipes: turn.dataRecipes,
          memoryRecipe: turn.memoryRecipe,
        },
      ])
    ),
  })

  /** What the store keeps of a state: its answered turns and their recipes. */
  const sessionInput = (state: HomeState, pending: string | null) => ({
    backend: getAPIBaseURL(),
    sessionId: state.sessionId,
    messages: state.messages,
    turns: state.turns.flatMap((turn) =>
      turn.status === "done" && turn.result
        ? [
            {
              id: turn.id,
              question: turn.question,
              result: turn.result,
              recipes: state.recipes[turn.id] ?? null,
            },
          ]
        : []
    ),
    pending,
  })

  const persist = (
    state: HomeState | null,
    pending: string | null = null,
    // Callers that write after an await pass the scope they captured before
    // it: the accessors behind it may be pending by then, and reading a
    // pending value throws.
    scope: string | null = sessionScope()
  ) => {
    if (!scope) return
    if (!state) {
      clearHomeSession(scope)
      return
    }
    writeHomeSession(scope, sessionInput(state, pending))
  }

  const initial = restoreState()
  const [state, setState] = createSignal<HomeState | null>(
    initial?.state ?? null
  )
  const current = () => (state()?.identity === identity() ? state() : null)
  let requestVersion = 0
  let activeController: AbortController | null = null
  let disposed = false
  // A reload or navigation aborts the in-flight request from under us. That
  // is an interruption, not a failure: its pending marker must survive the
  // page going away, or the question is lost with the reload.
  let leaving = false
  // A failure's "forget the pending question" write waits a moment. If the
  // failure was the page unloading (Chrome rejects the in-flight fetch as a
  // network error, sometimes before pagehide), the timer never runs and the
  // question survives the reload. If the page lives, the write happens.
  let pendingClear: {
    timer: ReturnType<typeof setTimeout>
    run: () => void
  } | null = null
  const settlePendingClear = (run: boolean) => {
    const settling = pendingClear
    if (!settling) return
    pendingClear = null
    clearTimeout(settling.timer)
    if (run) settling.run()
  }
  // pagehide leaves a pending clear alone: an unloading page never runs it,
  // and a page kept in the back/forward cache runs it once it is shown again.
  const markLeaving = () => {
    leaving = true
  }
  // A page restored from the back/forward cache is alive again.
  const markShown = () => {
    leaving = false
  }
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", markLeaving)
    window.addEventListener("pageshow", markShown)
    onCleanup(() => {
      window.removeEventListener("pagehide", markLeaving)
      window.removeEventListener("pageshow", markShown)
    })
  }

  /** Fetch again the evidence restored answers showed. Read-only. */
  const refreshEvidence = (
    saved: RestoredHomeSession,
    forIdentity: string,
    // Captured before an await, for the same reason as persist's scope.
    context: { user: User | null; graphId: string } = {
      user: options.user(),
      graphId: options.graphId?.() ?? "",
    }
  ) => {
    restoreController?.abort()
    restoreController = null
    const user = context.user
    if (!user?.uid) return
    const owed = saved.turns.filter(
      (turn) => turn.dataRecipes.length || turn.memoryRecipe
    )
    if (!owed.length) return
    const controller = new AbortController()
    restoreController = controller
    const graphId = context.graphId
    const backendURL = getAPIBaseURL()
    const live = () =>
      !disposed && !controller.signal.aborted && identity() === forIdentity
    for (const turn of owed) {
      const restored = turn.result
      void (async () => {
        const [datasets, memorySearch] = await Promise.all([
          Promise.all(
            turn.dataRecipes.map(async (entry) => {
              try {
                const data = await requestHomeData({
                  user,
                  graphId,
                  request: entry.request,
                  signal: controller.signal,
                  backendURL,
                })
                return [{ ...data, id: entry.sourceId }]
              } catch {
                return []
              }
            })
          ).then((rows) => rows.flat()),
          turn.memoryRecipe
            ? searchHomeMemories({
                user,
                graphId,
                ...turn.memoryRecipe,
                backendURL,
                signal: controller.signal,
              }).catch(() => undefined)
            : Promise.resolve(undefined),
        ])
        if (!live()) return
        // Only the turn still showing this restored answer takes the evidence.
        setState((value) =>
          value && value.identity === forIdentity
            ? {
                ...value,
                turns: value.turns.map((entry) =>
                  entry.id === turn.id && entry.result === restored
                    ? {
                        ...entry,
                        result: {
                          ...restored,
                          datasets,
                          ...(memorySearch ? { memorySearch } : {}),
                        },
                      }
                    : entry
                ),
              }
            : value
        )
      })()
    }
  }
  if (initial) refreshEvidence(initial.saved, initial.state.identity)

  /**
   * Write an answered turn into the main agent's Home session. Best effort:
   * the answer is already on screen and on this device, and the write is
   * idempotent (session id + turn id), so a lost one costs only the main
   * agent's copy of that turn.
   */
  const recordTurn = (value: HomeState, turnId: string) => {
    const user = options.user()
    const turn = value.turns.find((entry) => entry.id === turnId)
    if (!user?.uid || turn?.status !== "done" || !turn.result) return
    void putHomeChatTurn({
      user,
      graphId: options.graphId?.() ?? "",
      sessionId: value.sessionId,
      turnId,
      question: turn.question,
      answer: turn.result.message,
      view: homeTurnView(turn.result, value.recipes[turnId] ?? null),
      backendURL: getAPIBaseURL(),
    }).catch((cause: unknown) => {
      console.warn("[home] could not record the turn in the main agent", cause)
    })
  }

  /**
   * Nothing cached on this device: bring the Home session back from the main
   * agent's thread. Adopted only while Home is still empty for the identity
   * that asked, so a question asked meanwhile is never replaced.
   */
  let serverController: AbortController | null = null
  const restoreFromMainAgent = () => {
    serverController?.abort()
    serverController = null
    const user = options.user()
    if (!user?.uid || current()) return
    const controller = new AbortController()
    serverController = controller
    const forIdentity = identity()
    // Everything the callback needs from the accessors, read now: after the
    // await a query-backed accessor (the graph) can be pending, and that read
    // throws — which skipped the local copy and the evidence refresh.
    const scope = sessionScope()
    const graphId = options.graphId?.() ?? ""
    void getHomeChatSession({
      user,
      graphId,
      backendURL: getAPIBaseURL(),
      signal: controller.signal,
    })
      .then((session) => {
        if (
          !session ||
          disposed ||
          controller.signal.aborted ||
          identity() !== forIdentity ||
          state()?.identity === forIdentity
        )
          return
        const turns = session.turns.slice(-HOME_TURN_LIMIT).flatMap((turn) => {
          const restored = restoreHomeTurnView(
            turn.turnId,
            turn.question,
            turn.view,
            turn.answer
          )
          return restored ? [restored] : []
        })
        if (!turns.length) return
        const latest = turns.at(-1) as RestoredHomeTurn
        const saved: RestoredHomeSession = {
          sessionId: session.sessionId,
          messages: turns.slice(-4).flatMap((turn) => [
            {
              id: `${turn.id}:q`,
              role: "user" as const,
              content: turn.question,
            },
            {
              id: `${turn.id}:a`,
              role: "assistant" as const,
              content: turn.result.message,
            },
          ]),
          turns,
          result: latest.result,
          dataRecipes: latest.dataRecipes,
          memoryRecipe: latest.memoryRecipe,
          interrupted: null,
        }
        const next = restoredState(saved, forIdentity)
        setState(next)
        persist(next, null, scope)
        refreshEvidence(saved, forIdentity, { user, graphId })
      })
      .catch((cause: unknown) => {
        // The main agent's copy is a convenience here; Home still works.
        if (!controller.signal.aborted)
          console.warn("[home] could not restore the Home session", cause)
      })
  }
  if (!initial) restoreFromMainAgent()

  const request = useMutation(() => ({
    mutationFn: requestHomePanels,
    retry: false,
    // Snapshots and local conversation must not outlive this controller.
    gcTime: 0,
  }))

  const stop = () => {
    requestVersion += 1
    const wasBusy = !!activeController
    activeController?.abort()
    activeController = null
    setState((value) =>
      value
        ? {
            ...value,
            busy: false,
            progress: null,
            turns: value.turns.map((turn) =>
              turn.status === "pending"
                ? { ...turn, status: "stopped" as const }
                : turn
            ),
          }
        : null
    )
    request.reset()
    // A stopped question is not an interrupted one: keep what was shown.
    if (wasBusy && !disposed) persist(current())
  }
  const reset = () => {
    settlePendingClear(false)
    stop()
    restoreController?.abort()
    restoreController = null
    serverController?.abort()
    serverController = null
    setState(null)
    persist(null)
  }
  // One keyed effect: leave the old scope, then bring back the new one's
  // session, in that order (two effects would run in either order).
  createEffect(identity, (_next, previous) => {
    if (previous === undefined) return
    requestVersion += 1
    activeController?.abort()
    activeController = null
    restoreController?.abort()
    restoreController = null
    request.reset()
    const next = restoreState()
    setState(next?.state ?? null)
    if (next) refreshEvidence(next.saved, next.state.identity)
    else restoreFromMainAgent()
  })
  onCleanup(() => {
    // Leaving Home inside the app is not an unload: a failure still clears.
    settlePendingClear(!leaving)
    disposed = true
    requestVersion += 1
    activeController?.abort()
    activeController = null
    restoreController?.abort()
    restoreController = null
    serverController?.abort()
    serverController = null
    // Unmounting mid-answer (leaving Home) is not a reload: the request is
    // gone, so the saved pending marker is what offers the question again.
  })

  const submit = async (rawText: string): Promise<HomePanelsResult | null> => {
    // Signals are deferred; the controller is the immediate overlap guard.
    if (disposed || activeController) return null
    const instruction = rawText.trim()
    if (!instruction) return null
    const user = options.user()
    const capturedIdentity = identity()
    const previous = current()
    // This question's own pending marker replaces whatever was waiting.
    // Restored evidence keeps loading: earlier turns stay on screen.
    settlePendingClear(false)
    const initial: HomeState = previous
      ? { ...previous, restored: false, interrupted: null }
      : {
          identity: capturedIdentity,
          sessionId: newHomeChatId(),
          busy: false,
          progress: null,
          error: null,
          messages: [],
          turns: [],
          restored: false,
          interrupted: null,
          recipes: {},
        }
    if (!user?.uid || instruction.length > 4_000) {
      setState({
        ...initial,
        error: !user?.uid
          ? t(msg("Sign in before asking Ditto to arrange Home."))
          : t(msg("Keep the request under 4,000 characters.")),
      })
      return null
    }
    const snapshot = HomeSourcesSchema.safeParse(options.sources())
    if (!snapshot.success) {
      setState({
        ...initial,
        error: t(
          msg(
            "Home has too much or unavailable context. Refresh and try again."
          )
        ),
      })
      return null
    }
    const principal = user.uid
    const backendURL = getAPIBaseURL()
    const version = ++requestVersion
    const controller = new AbortController()
    activeController = controller
    const isCurrent = () =>
      !disposed &&
      version === requestVersion &&
      !controller.signal.aborted &&
      identity() === capturedIdentity &&
      options.user()?.uid === principal &&
      getAPIBaseURL() === backendURL
    const turnId = crypto.randomUUID()
    const previousPlan = latestResult(initial.turns)
    setState({
      ...initial,
      turns: [
        // A failed question went back into the box; sending it again replaces
        // that turn instead of stacking a second copy of the same failure.
        ...(initial.turns.at(-1)?.status === "error"
          ? initial.turns.slice(0, -1)
          : initial.turns),
        {
          id: turnId,
          question: instruction,
          result: null,
          status: "pending" as const,
        },
      ].slice(-HOME_TURN_LIMIT),
      busy: true,
      error: null,
      progress: { phase: "planning" },
    })
    // Written before the request: a reload while Ditto answers keeps the
    // earlier answers and offers this question again instead of losing both.
    persist(initial, instruction)
    // Paint busy state before Query's mutation transition begins.
    flush()
    /** Settle this question's turn in the latest state, keeping other turns. */
    const settle = (
      change: (value: HomeState) => HomeState
    ): HomeState | null => {
      let next: HomeState | null = null
      setState((value) => {
        if (!value || value.identity !== capturedIdentity) return value
        next = change(value)
        return next
      })
      return next
    }
    try {
      const plan = await request.mutate({
        user,
        sources: snapshot.data,
        instruction,
        previousPlan,
        messages: initial.messages.slice(-8),
        signal: controller.signal,
        onProgress: (progress) => {
          if (isCurrent())
            setState((value) => (value ? { ...value, progress } : null))
        },
        graphId: options.graphId?.() ?? "",
        timezone:
          options.timezone?.() ??
          Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
      if (!isCurrent()) return null
      const answered = settle((value) => {
        const turns = value.turns.map((turn) =>
          turn.id === turnId
            ? { ...turn, result: plan, status: "done" as const }
            : turn
        )
        const ids = new Set(turns.map((turn) => turn.id))
        return {
          ...value,
          busy: false,
          progress: null,
          error: null,
          restored: false,
          interrupted: null,
          turns,
          // Recipes only matter for restored turns still in the thread.
          recipes: Object.fromEntries(
            Object.entries(value.recipes).filter(([id]) => ids.has(id))
          ),
          messages: [
            ...initial.messages.slice(-6),
            { id: crypto.randomUUID(), role: "user", content: instruction },
            {
              id: crypto.randomUUID(),
              role: "assistant",
              content: plan.message,
            },
          ],
        }
      })
      if (answered) {
        persist(answered)
        recordTurn(answered, turnId)
      }
      return plan
    } catch (cause) {
      if (!isCurrent()) return null
      // Aborted by something other than Stop (the page unloading cancels the
      // fetch): keep the pending marker and offer the question again.
      if (
        leaving ||
        (cause instanceof DOMException && cause.name === "AbortError")
      ) {
        settle((value) => ({
          ...value,
          busy: false,
          progress: null,
          error: interruptedMessage(),
          interrupted: instruction,
          turns: value.turns.filter((turn) => turn.id !== turnId),
        }))
        return null
      }
      const error =
        cause instanceof HomePanelsValidationError
          ? t(msg("Ditto couldn't finish this answer. Please try again."))
          : toUserFacingError(cause, t, {
              operation: t(msg("Couldn't arrange Home")),
            }).message
      const failed =
        settle((value) => ({
          ...value,
          error,
          busy: false,
          progress: null,
          turns: value.turns.map((turn) =>
            turn.id === turnId ? { ...turn, status: "error" as const } : turn
          ),
        })) ?? initial
      // Failed, not interrupted: keep the earlier answers and drop the
      // marker, once it is clear the page is staying (see pendingClear).
      const scope = sessionScope()
      if (scope) {
        settlePendingClear(false)
        const input = sessionInput(failed, null)
        const run = () => writeHomeSession(scope, input)
        pendingClear = {
          run,
          timer: setTimeout(() => settlePendingClear(true), FAILURE_SETTLE_MS),
        }
      }
      return null
    } finally {
      if (version === requestVersion && !disposed) {
        activeController = null
        request.reset()
      }
    }
  }

  return {
    busy: () => current()?.busy ?? false,
    progress: () => current()?.progress ?? null,
    error: () => current()?.error ?? null,
    messages: () => current()?.messages ?? [],
    turns: () => current()?.turns ?? [],
    result: () => latestResult(current()?.turns ?? []),
    restored: () => current()?.restored ?? false,
    interrupted: () => current()?.interrupted ?? null,
    sessionId: () => current()?.sessionId ?? null,
    submit,
    stop,
    reset,
  }
}
