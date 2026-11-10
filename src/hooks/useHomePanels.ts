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
  homeSessionKey,
  type HomeSessionRecipes,
  pruneHomeSessions,
  readHomeSession,
  type RestoredHomeSession,
  writeHomeSession,
} from "@/lib/homeSession"

/** How long a failure waits before forgetting its question (see pendingClear). */
const FAILURE_SETTLE_MS = 1_500

interface HomeState {
  identity: string
  busy: boolean
  progress: HomeQueryProgress | null
  error: string | null
  messages: HomeMessage[]
  result: HomePanelsResult | null
  /** Brought back from storage (a reload or a return to Home), not asked now. */
  restored: boolean
  /** A question a reload cut off. The composer offers it again; never re-sent. */
  interrupted: string | null
  /** A restored answer's evidence recipes, kept until a new answer replaces it. */
  recipes: HomeSessionRecipes | null
}

/**
 * Plans Home views from read-only sources. The conversation and answer are
 * kept on this device (src/lib/homeSession.ts) so a reload or a return to Home
 * shows them again (DITTO-2146); the evidence behind them is fetched again,
 * never stored.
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
  result: Accessor<HomePanelsResult | null>
  restored: Accessor<boolean>
  interrupted: Accessor<string | null>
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
    if (!saved || (!saved.result && !saved.interrupted)) return null
    return {
      saved,
      state: {
        identity: identity(),
        busy: false,
        progress: null,
        error: saved.interrupted ? interruptedMessage() : null,
        messages: saved.messages,
        result: saved.result,
        restored: true,
        interrupted: saved.interrupted,
        recipes: {
          dataRecipes: saved.dataRecipes,
          memoryRecipe: saved.memoryRecipe,
        },
      },
    }
  }

  const persist = (state: HomeState | null, pending: string | null = null) => {
    const scope = sessionScope()
    if (!scope) return
    if (!state) {
      clearHomeSession(scope)
      return
    }
    writeHomeSession(scope, {
      backend: getAPIBaseURL(),
      messages: state.messages,
      result: state.result,
      pending,
      recipes: state.recipes,
    })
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

  /** Fetch again the evidence a restored answer showed. Read-only. */
  const refreshEvidence = (saved: RestoredHomeSession, forIdentity: string) => {
    restoreController?.abort()
    restoreController = null
    const result = saved.result
    const user = options.user()
    if (!result || !user?.uid) return
    if (!saved.dataRecipes.length && !saved.memoryRecipe) return
    const controller = new AbortController()
    restoreController = controller
    const graphId = options.graphId?.() ?? ""
    const backendURL = getAPIBaseURL()
    const stillShowing = () =>
      !disposed &&
      !controller.signal.aborted &&
      identity() === forIdentity &&
      state()?.result === result
    void (async () => {
      const [datasets, memorySearch] = await Promise.all([
        Promise.all(
          saved.dataRecipes.map(async (entry) => {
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
        saved.memoryRecipe
          ? searchHomeMemories({
              user,
              graphId,
              ...saved.memoryRecipe,
              backendURL,
              signal: controller.signal,
            }).catch(() => undefined)
          : Promise.resolve(undefined),
      ])
      if (!stillShowing()) return
      setState((value) =>
        value && value.result === result
          ? {
              ...value,
              result: {
                ...result,
                datasets,
                ...(memorySearch ? { memorySearch } : {}),
              },
            }
          : value
      )
    })()
  }
  if (initial) refreshEvidence(initial.saved, initial.state.identity)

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
      value ? { ...value, busy: false, progress: null } : null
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
    settlePendingClear(false)
    restoreController?.abort()
    restoreController = null
    const initial: HomeState = previous
      ? { ...previous, restored: false, interrupted: null }
      : {
          identity: capturedIdentity,
          busy: false,
          progress: null,
          error: null,
          messages: [],
          result: null,
          restored: false,
          interrupted: null,
          recipes: null,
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
    setState({
      ...initial,
      busy: true,
      error: null,
      progress: { phase: "planning" },
    })
    // Written before the request: a reload while Ditto answers keeps the
    // previous answer and offers this question again instead of losing both.
    persist(initial, instruction)
    // Paint busy state before Query's mutation transition begins.
    flush()
    try {
      const plan = await request.mutate({
        user,
        sources: snapshot.data,
        instruction,
        previousPlan: initial.result,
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
      const answered: HomeState = {
        identity: capturedIdentity,
        busy: false,
        progress: null,
        error: null,
        result: plan,
        restored: false,
        interrupted: null,
        recipes: null,
        messages: [
          ...initial.messages.slice(-6),
          { id: crypto.randomUUID(), role: "user", content: instruction },
          { id: crypto.randomUUID(), role: "assistant", content: plan.message },
        ],
      }
      setState(answered)
      persist(answered)
      return plan
    } catch (cause) {
      if (!isCurrent()) return null
      // Aborted by something other than Stop (the page unloading cancels the
      // fetch): keep the pending marker and offer the question again.
      if (
        leaving ||
        (cause instanceof DOMException && cause.name === "AbortError")
      ) {
        setState({
          ...initial,
          busy: false,
          progress: null,
          error: interruptedMessage(),
          interrupted: instruction,
        })
        return null
      }
      const error =
        cause instanceof HomePanelsValidationError
          ? t(msg("Ditto couldn't finish this answer. Please try again."))
          : toUserFacingError(cause, t, {
              operation: t(msg("Couldn't arrange Home")),
            }).message
      setState({ ...initial, error, busy: false, progress: null })
      // Failed, not interrupted: keep the earlier answer and drop the marker,
      // once it is clear the page is staying (see pendingClear).
      const scope = sessionScope()
      const backend = getAPIBaseURL()
      if (scope) {
        settlePendingClear(false)
        const run = () =>
          writeHomeSession(scope, {
            backend,
            messages: initial.messages,
            result: initial.result,
            pending: null,
            recipes: initial.recipes,
          })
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
    result: () => current()?.result ?? null,
    restored: () => current()?.restored ?? false,
    interrupted: () => current()?.interrupted ?? null,
    submit,
    stop,
    reset,
  }
}
