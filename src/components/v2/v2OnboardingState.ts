import { createSignal } from "solid-js"
import { z } from "zod"
import { isNativePlatform } from "@/lib/platform"
import type { Memory } from "@/types/memory"

// v2 resets the stored deck: the card set, its order, and the resolution
// vocabulary all changed, and an old "dismissed" record would silently hide a
// card that now means something different. Onboarding only activates on an
// empty personal Main, so an established account never sees the reset.
export const V2_ONBOARDING_VERSION = "v2" as const

export const V2OnboardingCardIDSchema = z.enum([
  "connect-chats",
  "claim-handle",
  "connect-agents",
  "enable-notifications",
  "setup-complete",
])

export type V2OnboardingCardID = z.infer<typeof V2OnboardingCardIDSchema>

export const V2OnboardingSetupSchema = z.object({
  kind: z.literal("onboarding_setup"),
  version: z.literal(V2_ONBOARDING_VERSION),
  cards: z.array(
    z.object({
      id: V2OnboardingCardIDSchema,
      title: z.string(),
      summary: z.string(),
    })
  ),
})

export type V2OnboardingSetup = z.infer<typeof V2OnboardingSetupSchema>

/**
 * How a card left the deck.
 *
 * `completed` is earned — a real query or mutation confirmed the account
 * changed. `skipped` is the person's explicit choice to stop being asked.
 * "Later" is deliberately NOT a resolution: it rotates the card to the back of
 * the deck in memory, so a card can never be lost to a stray tap or swipe.
 */
export type V2OnboardingResolution = "completed" | "skipped"

export type V2OnboardingActivationContext = {
  uid: string
  isPersonalMain: boolean
  surface: string
  authPending: boolean
  historyPending: boolean
  historyError: boolean
  messageCount: number
}

export function isV2OnboardingPersonalMain(
  activeThreadId: string | null,
  activeKgID: string | undefined,
  hasPendingAgentThread: boolean
): boolean {
  // A new agent chat has no thread ID until the first send. It must not be
  // mistaken for empty Main and redirected away from its pending target.
  return (
    !hasPendingAgentThread &&
    !activeThreadId &&
    (!activeKgID || activeKgID === "main")
  )
}

/**
 * Whether this load asked for the deck to be opened for review.
 *
 * Onboarding activates only on a Main that loaded empty, which is correct and
 * also makes the flow unreachable for anyone reviewing a preview build from
 * their own established account. `?onboarding=preview` opens it anyway, and
 * resets the stored deck so each visit starts from card one.
 *
 * Every completion check still runs, so a card the account has genuinely
 * finished stays finished — this reopens the deck, it does not fake progress.
 * Production builds ignore the parameter entirely.
 */
export function isV2OnboardingPreviewRequested(): boolean {
  if (import.meta.env.MODE === "production") return false
  if (typeof window === "undefined") return false
  return (
    new URLSearchParams(window.location.search).get("onboarding") === "preview"
  )
}

export function shouldActivateV2Onboarding(
  context: V2OnboardingActivationContext
): boolean {
  if (
    !context.uid ||
    context.authPending ||
    !context.isPersonalMain ||
    (context.surface !== "chat" &&
      !(context.surface === "new-chat" && isV2OnboardingPreviewRequested()))
  ) {
    return false
  }
  if (isV2OnboardingPreviewRequested()) return true
  // The home surface is the agent directory. An empty personal Main must not
  // pull Back to chats (or a Space switch) straight into onboarding again.
  // Opening Main itself still offers setup; explicit preview links also do.
  return (
    !context.historyPending &&
    !context.historyError &&
    context.messageCount === 0
  )
}

type StoredV2OnboardingState = {
  active: boolean
  activatedAt: number | null
  resolutions: Partial<Record<V2OnboardingCardID, V2OnboardingResolution>>
}

/**
 * The deck, in the order a new account meets it: the product pitch first
 * (chats), then the ten-second identity step, then the power-user step, then
 * the close. `setup-complete` is a real card rather than an implicit end state
 * so finishing setup has a moment — and a place to point at everything the
 * account has not met yet.
 */
const SETUP: V2OnboardingSetup = {
  kind: "onboarding_setup",
  version: V2_ONBOARDING_VERSION,
  cards: [
    {
      id: "connect-chats",
      title: "Bring your chats in",
      summary:
        "Pick which apps Ditto reads. Nothing connects until you approve its sign-in.",
    },
    {
      id: "claim-handle",
      title: "Claim your @",
      summary: "The name friends and shared files will show.",
    },
    {
      id: "connect-agents",
      title: "Connect your coding agent",
      summary: "Give Codex or Claude Code the same memory you have, over MCP.",
    },
    {
      id: "enable-notifications",
      title: "Keep Ditto close",
      summary:
        "Let shared files and ongoing work reach you when Ditto is in the background.",
    },
    {
      id: "setup-complete",
      title: "You're set up",
      summary: "What is connected, and where to go next.",
    },
  ],
}

/** Cards that represent real setup work, excluding the closing summary. */
export function v2OnboardingTaskCardIDs(): V2OnboardingCardID[] {
  return SETUP.cards
    .filter(
      (card) =>
        card.id !== "setup-complete" &&
        (card.id !== "enable-notifications" || isNativePlatform())
    )
    .map((card) => card.id)
}

const EMPTY_STATE: StoredV2OnboardingState = {
  active: false,
  activatedAt: null,
  resolutions: {},
}

const memoriesByUIDAndTimestamp = new Map<string, readonly Memory[]>()
const [stateRevision, setStateRevision] = createSignal(0)

const storageKey = (uid: string) =>
  `ditto.v2.onboarding.${V2_ONBOARDING_VERSION}.${uid}`

function readStoredState(uid: string): StoredV2OnboardingState {
  if (!uid || typeof window === "undefined") return EMPTY_STATE

  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(storageKey(uid)) ?? "null"
    )
    if (!parsed || typeof parsed !== "object") return EMPTY_STATE

    const candidate = parsed as {
      active?: unknown
      activatedAt?: unknown
      resolutions?: unknown
    }
    const resolutions: StoredV2OnboardingState["resolutions"] = {}
    if (candidate.resolutions && typeof candidate.resolutions === "object") {
      for (const cardID of V2OnboardingCardIDSchema.options) {
        const value = (candidate.resolutions as Record<string, unknown>)[cardID]
        if (value === "completed" || value === "skipped") {
          resolutions[cardID] = value
        }
      }
    }

    return {
      active: candidate.active === true,
      activatedAt:
        typeof candidate.activatedAt === "number" &&
        Number.isFinite(candidate.activatedAt)
          ? candidate.activatedAt
          : null,
      resolutions,
    }
  } catch {
    return EMPTY_STATE
  }
}

function writeStoredState(uid: string, state: StoredV2OnboardingState): void {
  if (!uid || typeof window === "undefined") return
  window.localStorage.setItem(storageKey(uid), JSON.stringify(state))
  setStateRevision((revision) => revision + 1)
}

export function v2OnboardingStateRevision(): number {
  return stateRevision()
}

// A preview reset happens once per page load, not once per activation check —
// the effect that calls this re-runs, and resetting on every pass would undo
// the reviewer's answers as fast as they gave them.
let previewResetForUID = ""

export function activateV2Onboarding(uid: string): void {
  if (isV2OnboardingPreviewRequested() && previewResetForUID !== uid) {
    previewResetForUID = uid
    writeStoredState(uid, {
      active: true,
      activatedAt: Date.now(),
      resolutions: {},
    })
    return
  }
  const state = readStoredState(uid)
  if (state.active && state.activatedAt !== null) return
  writeStoredState(uid, {
    ...state,
    active: true,
    activatedAt: state.activatedAt ?? Date.now(),
  })
}

export function resolveV2OnboardingCard(
  uid: string,
  cardID: V2OnboardingCardID,
  resolution: V2OnboardingResolution
): void {
  const state = readStoredState(uid)
  if (state.resolutions[cardID] === resolution) return
  writeStoredState(uid, {
    active: true,
    activatedAt: state.activatedAt ?? Date.now(),
    resolutions: { ...state.resolutions, [cardID]: resolution },
  })
}

/**
 * Skip the rest of setup in one move. The summary card is marked skipped too,
 * so the deck closes instead of parking on the close card forever.
 */
export function skipRemainingV2OnboardingCards(uid: string): void {
  const state = readStoredState(uid)
  const resolutions = { ...state.resolutions }
  let changed = false
  for (const card of SETUP.cards) {
    if (resolutions[card.id] !== undefined) continue
    resolutions[card.id] = "skipped"
    changed = true
  }
  if (!changed) return
  writeStoredState(uid, {
    active: true,
    activatedAt: state.activatedAt ?? Date.now(),
    resolutions,
  })
}

export function isV2OnboardingActive(uid: string): boolean {
  return readStoredState(uid).active
}

export function isV2OnboardingCardResolved(
  uid: string,
  cardID: V2OnboardingCardID
): boolean {
  return readStoredState(uid).resolutions[cardID] !== undefined
}

export function v2OnboardingCardResolution(
  uid: string,
  cardID: V2OnboardingCardID
): V2OnboardingResolution | undefined {
  return readStoredState(uid).resolutions[cardID]
}

/**
 * True while the onboarding deck owns the handle question.
 *
 * The app also has a modal handle prompt, which fires on any account without a
 * handle — including a brand-new one that is looking at the "Claim your @"
 * card. Two prompts for the same field, one of them blocking the whole app on
 * first load, is the first thing a new account would see.
 *
 * Skipping the card counts as owning it too: an account that was asked and
 * declined should not be asked again by a modal a second later. Only a claimed
 * handle releases the question, and by then the modal has nothing to ask.
 */
export function v2OnboardingOwnsHandlePrompt(uid: string): boolean {
  const state = readStoredState(uid)
  return state.active && state.resolutions["claim-handle"] !== "completed"
}

export function hasUnresolvedV2OnboardingCards(uid: string): boolean {
  const state = readStoredState(uid)
  return (
    state.active &&
    SETUP.cards.some(
      (card) =>
        (card.id !== "enable-notifications" || isNativePlatform()) &&
        state.resolutions[card.id] === undefined
    )
  )
}

/**
 * True once the account has started setup but stopped short of finishing it —
 * the signal the empty conversation uses to offer a way back in. A deck that is
 * still on screen is not "unfinished", so callers pass `deckVisible` to keep the
 * two affordances from appearing at once.
 */
export function hasUnfinishedV2OnboardingWork(uid: string): boolean {
  const state = readStoredState(uid)
  if (!state.active) return false
  return v2OnboardingTaskCardIDs().some(
    (cardID) => state.resolutions[cardID] === "skipped"
  )
}

/** Re-open every skipped card. Completed work stays completed. */
export function resumeV2Onboarding(uid: string): void {
  const state = readStoredState(uid)
  const resolutions: StoredV2OnboardingState["resolutions"] = {}
  let changed = false
  for (const card of SETUP.cards) {
    const resolution = state.resolutions[card.id]
    if (resolution === "completed") {
      resolutions[card.id] = resolution
      continue
    }
    if (resolution !== undefined) changed = true
  }
  if (!changed) return
  writeStoredState(uid, {
    active: true,
    activatedAt: state.activatedAt ?? Date.now(),
    resolutions,
  })
}

/**
 * The onboarding row is a stable, frontend-only projection into the existing
 * conversation renderer. It deliberately does not claim backend durability:
 * the real Main history remains authoritative and suppresses first activation
 * unless it was observed empty.
 */
export function getV2OnboardingMemories(uid: string): readonly Memory[] {
  const state = readStoredState(uid)
  const activatedAt = state.activatedAt ?? 0
  const cacheKey = `${uid}:${activatedAt}`
  const cached = memoriesByUIDAndTimestamp.get(cacheKey)
  if (cached) return cached

  // Two bubbles, not four. Every extra scripted line costs a timestamped row,
  // and four of them pushed the setup card — the only thing on this screen a
  // person can act on — below the fold on a laptop.
  const text = [
    "Welcome to Ditto!",
    "Ditto is a private operating system for chats, files, and friends across any platform, and any notification or task can be handled by your Ditto.\n\n**Let\u2019s get you set up — it takes about a minute.**",
  ]
  const memories: readonly Memory[] = [
    ...text.map<Memory>((content, index) => ({
      id: `v2-onboarding-${V2_ONBOARDING_VERSION}-${uid}-welcome-${index + 1}`,
      timestamp: new Date(activatedAt + index),
      source: "onboarding",
      output: [{ type: "text", content }],
    })),
    {
      id: `v2-onboarding-${V2_ONBOARDING_VERSION}-${uid}-deck`,
      timestamp: new Date(activatedAt + text.length),
      source: "onboarding",
      output: [
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: `v2-onboarding-${V2_ONBOARDING_VERSION}`,
            output: JSON.stringify(SETUP),
          },
        },
      ],
    },
  ]
  memoriesByUIDAndTimestamp.set(cacheKey, memories)
  return memories
}
