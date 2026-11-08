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

interface HomeState {
  identity: string
  busy: boolean
  progress: HomeQueryProgress | null
  error: string | null
  messages: HomeMessage[]
  result: HomePanelsResult | null
}

/** Local, bounded view planning only. No persisted state or source mutations. */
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
  const [state, setState] = createSignal<HomeState | null>(null)
  const current = () => (state()?.identity === identity() ? state() : null)
  let requestVersion = 0
  let activeController: AbortController | null = null
  let disposed = false

  const request = useMutation(() => ({
    mutationFn: requestHomePanels,
    retry: false,
    // Snapshots and local conversation must not outlive this controller.
    gcTime: 0,
  }))

  const stop = () => {
    requestVersion += 1
    activeController?.abort()
    activeController = null
    setState((value) =>
      value ? { ...value, busy: false, progress: null } : null
    )
    request.reset()
  }
  const reset = () => {
    stop()
    setState(null)
  }
  createEffect(identity, (_next, previous) => {
    if (previous !== undefined) reset()
  })
  onCleanup(() => {
    disposed = true
    stop()
  })

  const submit = async (rawText: string): Promise<HomePanelsResult | null> => {
    // Signals are deferred; the controller is the immediate overlap guard.
    if (disposed || activeController) return null
    const instruction = rawText.trim()
    if (!instruction) return null
    const user = options.user()
    const capturedIdentity = identity()
    const previous = current()
    const initial: HomeState = previous ?? {
      identity: capturedIdentity,
      busy: false,
      progress: null,
      error: null,
      messages: [],
      result: null,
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
      setState({
        identity: capturedIdentity,
        busy: false,
        progress: null,
        error: null,
        result: plan,
        messages: [
          ...initial.messages.slice(-6),
          { id: crypto.randomUUID(), role: "user", content: instruction },
          { id: crypto.randomUUID(), role: "assistant", content: plan.message },
        ],
      })
      return plan
    } catch (cause) {
      if (!isCurrent()) return null
      const error =
        cause instanceof HomePanelsValidationError
          ? t(msg("Ditto couldn't finish this answer. Please try again."))
          : toUserFacingError(cause, t, {
              operation: t(msg("Couldn't arrange Home")),
            }).message
      setState({ ...initial, error, busy: false, progress: null })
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
    submit,
    stop,
    reset,
  }
}
