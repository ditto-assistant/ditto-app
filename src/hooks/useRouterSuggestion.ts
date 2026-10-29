import {
  type Accessor,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
} from "solid-js"
import {
  getRouterSuggestion,
  type RouterSuggestion,
  type RouterSuggestionSnapshot,
  type RouterSuggestionTarget,
} from "@/api/routerSuggestions"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import { getAPIBaseURL } from "@/firebaseConfig"

interface Options {
  scope: Accessor<RemoteSessionScope | null>
  target: Accessor<RouterSuggestionTarget | null>
  enabled: Accessor<boolean>
  blocked: Accessor<boolean>
  draftRevision: Accessor<number>
  localTurn: Accessor<string>
}
interface Slot {
  revision: number
  turnKey: string
  suppressedThrough: number
  needsBaseline: boolean
}
interface Context {
  scope: RemoteSessionScope
  target: RouterSuggestionTarget
  identity: string
  draftRevision: number
  localTurn: string
  slot: Slot
}
interface Offer {
  candidate: RouterSuggestion
  context: Context
}

const identity = (scope: RemoteSessionScope, target: RouterSuggestionTarget) =>
  JSON.stringify([
    getAPIBaseURL(),
    scope.user.uid,
    scope.accountVersion,
    target.graphKgId,
    target.threadId,
    target.controlId,
    target.endpointId,
    target.nativeSessionId,
  ])
const live = (candidate: RouterSuggestion) =>
  Date.parse(candidate.expiresAt) > Date.now() &&
  Date.parse(candidate.createdAt) < Date.parse(candidate.expiresAt)

/** Runtime-only capture; neither a generation request nor a composer draft. */
export function useRouterSuggestion(options: Options) {
  const [offer, setOffer] = createSignal<Offer | null>(null)
  const [accepting, setAccepting] = createSignal(false)
  const [epoch, setEpoch] = createSignal(0)
  const [visible, setVisible] = createSignal(
    document.visibilityState !== "hidden"
  )
  // Keep dismissal/edit fences when navigating A → B → A. No text or authority
  // is cached: every offer and acceptance still needs a fresh scoped GET.
  // Retain the small numeric fences for this hook lifetime; eviction replays
  // previously dismissed generations.
  const slots = new Map<string, Slot>()
  let context: Context | null = null
  let acceptController: AbortController | undefined
  onMount(() => {
    const change = () => setVisible(document.visibilityState !== "hidden")
    document.addEventListener("visibilitychange", change)
    onCleanup(() => document.removeEventListener("visibilitychange", change))
  })

  const current = (captured: Context) => {
    const scope = options.scope()
    const target = options.target()
    return (
      context === captured &&
      scope === captured.scope &&
      !!target &&
      identity(scope, target) === captured.identity &&
      options.draftRevision() === captured.draftRevision &&
      options.localTurn() === captured.localTurn &&
      options.enabled() &&
      !options.blocked() &&
      visible()
    )
  }
  const suppress = (slot: Slot) => {
    slot.suppressedThrough = Math.max(slot.suppressedThrough, slot.revision)
    if (slot.revision < 0) slot.needsBaseline = true
  }
  const observe = (slot: Slot, snapshot: RouterSuggestionSnapshot) => {
    if (
      snapshot.revision < slot.revision ||
      (snapshot.revision === slot.revision && snapshot.turnKey !== slot.turnKey)
    )
      return false
    slot.revision = snapshot.revision
    slot.turnKey = snapshot.turnKey
    if (slot.needsBaseline) {
      slot.suppressedThrough = snapshot.revision
      slot.needsBaseline = false
    }
    return snapshot.revision > slot.suppressedThrough
  }

  createEffect(() => {
    epoch()
    const scope = options.scope()
    const target = options.target()
    const draftRevision = options.draftRevision()
    const localTurn = options.localTurn()
    const enabled = options.enabled()
    const blocked = options.blocked()
    const isVisible = visible()
    const key = scope && target ? identity(scope, target) : ""
    const previous = context
    context = null
    acceptController?.abort()
    setAccepting(false)
    setOffer(null)
    if (!scope || !target) return
    let slot = slots.get(key)
    if (!slot) {
      slot = {
        revision: -1,
        turnKey: "",
        suppressedThrough: -1,
        needsBaseline: false,
      }
      slots.set(key, slot)
    }
    if (
      previous?.identity === key &&
      (previous.draftRevision !== draftRevision ||
        previous.localTurn !== localTurn)
    )
      suppress(slot)
    const captured: Context = {
      scope,
      target,
      identity: key,
      draftRevision,
      localTurn,
      slot,
    }
    context = captured
    if (!enabled || blocked || !isVisible) return

    let controller: AbortController | undefined
    let expiry: ReturnType<typeof setTimeout> | undefined
    let sequence = 0
    const poll = async () => {
      controller?.abort()
      controller = new AbortController()
      const signal = controller.signal
      const request = ++sequence
      try {
        const snapshot = await getRouterSuggestion(target, scope.user, signal)
        if (signal.aborted || request !== sequence || !current(captured)) return
        clearTimeout(expiry)
        if (
          !observe(captured.slot, snapshot) ||
          !snapshot.suggestion ||
          !live(snapshot.suggestion)
        ) {
          setOffer(null)
          return
        }
        const candidate = snapshot.suggestion
        setOffer({ candidate, context: captured })
        expiry = setTimeout(
          () => {
            if (current(captured)) setOffer(null)
          },
          Math.max(0, Date.parse(candidate.expiresAt) - Date.now())
        )
      } catch {
        // A failed refresh can mean revoked access or a scope mismatch. Hide
        // the optional offer until a successful snapshot confirms it again.
        if (!signal.aborted && current(captured)) setOffer(null)
      }
    }
    void poll()
    const interval = setInterval(() => void poll(), 5_000)
    onCleanup(() => {
      controller?.abort()
      clearInterval(interval)
      clearTimeout(expiry)
    })
  })
  onCleanup(() => acceptController?.abort())

  const candidate = () => {
    const value = offer()
    return value && current(value.context) && live(value.candidate)
      ? value.candidate
      : null
  }
  const invalidate = () => {
    if (context) suppress(context.slot)
    setEpoch((value) => value + 1)
  }
  const accept = async (): Promise<string | null> => {
    const value = offer()
    if (!value || !candidate() || accepting()) return null
    const { candidate: offered, context: captured } = value
    const clearOffered = () =>
      setOffer((current) =>
        current?.context === captured &&
        current.candidate.id === offered.id &&
        current.candidate.revision === offered.revision &&
        current.candidate.turnKey === offered.turnKey &&
        current.candidate.text === offered.text &&
        current.candidate.expiresAt === offered.expiresAt
          ? null
          : current
      )
    const controller = new AbortController()
    acceptController = controller
    setAccepting(true)
    try {
      const snapshot = await getRouterSuggestion(
        captured.target,
        captured.scope.user,
        controller.signal
      )
      if (controller.signal.aborted || !current(captured)) return null
      const allowed = observe(captured.slot, snapshot)
      const fresh = snapshot.suggestion
      if (
        !allowed ||
        !fresh ||
        !live(fresh) ||
        fresh.id !== offered.id ||
        fresh.revision !== offered.revision ||
        fresh.turnKey !== offered.turnKey ||
        fresh.text !== offered.text ||
        fresh.expiresAt !== offered.expiresAt
      ) {
        clearOffered()
        return null
      }
      suppress(captured.slot)
      setOffer(null)
      return fresh.text
    } catch {
      if (current(captured)) clearOffered()
      return null
    } finally {
      if (acceptController === controller) {
        acceptController = undefined
        setAccepting(false)
      }
    }
  }
  return { candidate, accepting, accept, dismiss: invalidate, invalidate }
}
