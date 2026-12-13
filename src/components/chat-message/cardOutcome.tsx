import { createContext, untrack, useContext } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  type ChatCardDecision,
  type ChatCardOutcome,
  reportChatCardOutcome,
} from "@/api/chatCardOutcome"
// Namespace imports, read inside try: a card rendered without these providers
// (or under a test mock that omits them) reports nothing instead of failing.
import * as authHooks from "@/hooks/useAuth"
import * as graphHooks from "@/hooks/useActiveGraph"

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

// The chat a feed is showing ("main" or an agent thread id). ChatFeed provides
// it; a card drawn anywhere else (a memory modal, a temporary chat, an
// artifact view) is not in a chat the agent is waiting in, so it reads null
// and reports nothing rather than resuming whichever chat happens to be open.
const CardChatContext = createContext<(() => string | undefined) | null>(null)

export function CardChatProvider(props: {
  sessionId: () => string | undefined
  children: JSX.Element
}) {
  return (
    <CardChatContext value={props.sessionId}>{props.children}</CardChatContext>
  )
}

function useOptionalActiveGraphKgID(): () => string | undefined {
  try {
    return graphHooks.useActiveGraphKgID()
  } catch {
    return () => undefined
  }
}

/**
 * Returns `report(decision, title, fields)`. Call it after the card's own
 * endpoint has recorded the decision (or immediately, for a dismissal that has
 * no store). The chat is the one the card was drawn in, captured when the card
 * mounted, so switching chats before deciding still resumes the right one; a
 * card in no known chat (outside ChatFeed) reports nothing. A failed report is
 * not surfaced — the decision itself already landed, and the person can still
 * type to continue — but it unlatches, so a later call can send it again.
 */
export function useCardOutcome(
  options: {
    /**
     * Report every outcome, not just the first. For a card that can produce
     * more than one (a suggested team adding one agent, then the rest); the
     * backend resumes once per distinct outcome, so a repeat of the same one
     * is a no-op there.
     */
    repeatable?: boolean
  } = {}
): (
  decision: ChatCardDecision,
  title?: string,
  fields?: Pick<
    ChatCardOutcome,
    "provider" | "binding" | "rosterId" | "host" | "login"
  >
) => void {
  const scope = useContext(CardOutcomeContext)
  // Outside a card scope (a test, a card drawn elsewhere) there is nothing to
  // report and no reason to read auth, threads or the active graph.
  if (!scope?.toolCallId) return () => {}
  const toolCallId = scope.toolCallId
  const chat = useContext(CardChatContext)
  // Never guess the chat: an unknown one would resume the wrong conversation.
  const sessionId = untrack(
    () => scope.conversationThreadID || chat?.() || undefined
  )
  if (!sessionId) return () => {}
  const auth = useOptionalAuth()
  const graph = useOptionalActiveGraphKgID()
  const kgId = untrack(() => graph())
  let reported = false
  return (decision, title, fields) => {
    const uid = auth?.user()?.uid
    if (!uid || reported) return
    // A repeatable card never latches: the backend keys its resume by the
    // outcome itself, so only a new outcome starts a turn.
    reported = !options.repeatable
    // A report that did not reach the backend may be sent again; one that
    // did is final (the backend resumes once per card).
    const retry = () => {
      reported = false
    }
    void reportChatCardOutcome(uid, toolCallId, {
      kind: scope.kind,
      decision,
      title: clipTitle(title),
      sessionId,
      ...(kgId ? { kgId } : {}),
      ...(fields?.provider ? { provider: fields.provider } : {}),
      ...(fields?.binding ? { binding: fields.binding } : {}),
      ...(fields?.rosterId ? { rosterId: fields.rosterId } : {}),
      ...(fields?.host ? { host: fields.host } : {}),
      ...(fields?.login ? { login: fields.login } : {}),
    }).then((res) => {
      if (res.err) retry()
    }, retry)
  }
}

// The backend keeps 120 runes; cut by code point so an emoji at the limit is
// never split into a lone surrogate.
function clipTitle(title: string | undefined): string | undefined {
  const trimmed = title?.trim()
  if (!trimmed) return undefined
  return Array.from(trimmed).slice(0, 120).join("")
}

function useOptionalAuth(): ReturnType<typeof authHooks.useAuth> | undefined {
  try {
    return authHooks.useAuth()
  } catch {
    return undefined
  }
}
