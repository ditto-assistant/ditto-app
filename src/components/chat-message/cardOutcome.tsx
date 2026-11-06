import { createContext, untrack, useContext } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  type ChatCardDecision,
  reportChatCardOutcome,
} from "@/api/chatCardOutcome"
// Namespace imports, read inside try: a card rendered without these providers
// (or under a test mock that omits them) reports nothing instead of failing.
import * as authHooks from "@/hooks/useAuth"
import * as graphHooks from "@/hooks/useActiveGraph"
import * as threadHooks from "@/hooks/useThreads"

/**
 * Which card a component is rendering, so its buttons can report the person's
 * decision to the agent (DITTO-2468). GenerativeCardRuntime provides it around
 * every registry card; a card outside it reports nothing.
 */
type CardOutcomeScope = {
  kind: string
  toolCallId?: string
  conversationThreadID?: string
}

// Optional: a card outside the runtime reads null and reports nothing.
const CardOutcomeContext = createContext<CardOutcomeScope | null>(null)

export function CardOutcomeProvider(props: {
  scope: CardOutcomeScope
  children: JSX.Element
}) {
  return (
    <CardOutcomeContext value={props.scope}>
      {props.children}
    </CardOutcomeContext>
  )
}

function useOptionalActiveGraphKgID(): () => string | undefined {
  try {
    return graphHooks.useActiveGraphKgID()
  } catch {
    return () => undefined
  }
}

function useOptionalThreadId(): string | undefined {
  try {
    return threadHooks.useOptionalThreads()?.activeThreadId() ?? undefined
  } catch {
    return undefined
  }
}

/**
 * Returns `report(decision, title)`. Call it after the card's own endpoint has
 * recorded the decision (or immediately, for a dismissal that has no store).
 * The chat is the one the card was drawn in, captured when the card mounted,
 * so switching chats before deciding still resumes the right one. Failures are
 * swallowed: the decision itself already landed, and the person can still
 * type to continue.
 */
export function useCardOutcome(): (
  decision: ChatCardDecision,
  title?: string
) => void {
  const scope = useContext(CardOutcomeContext)
  // Outside a card scope (a test, a card drawn elsewhere) there is nothing to
  // report and no reason to read auth, threads or the active graph.
  if (!scope?.toolCallId) return () => {}
  const toolCallId = scope.toolCallId
  const auth = useOptionalAuth()
  const graph = useOptionalActiveGraphKgID()
  const sessionId = untrack(
    () => scope.conversationThreadID || useOptionalThreadId() || "main"
  )
  const kgId = untrack(() => graph())
  let reported = false
  return (decision, title) => {
    const uid = auth?.user()?.uid
    if (!uid || reported) return
    reported = true
    void reportChatCardOutcome(uid, toolCallId, {
      kind: scope.kind,
      decision,
      title: title?.trim().slice(0, 120) || undefined,
      sessionId,
      ...(kgId ? { kgId } : {}),
    }).catch(() => {})
  }
}

function useOptionalAuth(): ReturnType<typeof authHooks.useAuth> | undefined {
  try {
    return authHooks.useAuth()
  } catch {
    return undefined
  }
}
