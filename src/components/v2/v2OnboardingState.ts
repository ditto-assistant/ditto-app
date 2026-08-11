import { createSignal } from "solid-js"
import { z } from "zod"
import { isNativeIOSPlatform } from "@/lib/platform"
import type { Memory } from "@/types/memory"

export const V2_ONBOARDING_VERSION = "v1" as const

export const V2OnboardingCardIDSchema = z.enum([
  "connect-chats",
  "connect-agents",
  "claim-handle",
  "enable-notifications",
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
export type V2OnboardingResolution = "completed" | "dismissed"

export type V2OnboardingActivationContext = {
  uid: string
  isPersonalMain: boolean
  surface: string
  authPending: boolean
  historyPending: boolean
  historyError: boolean
  messageCount: number
}

export function shouldActivateV2Onboarding(
  context: V2OnboardingActivationContext
): boolean {
  return (
    Boolean(context.uid) &&
    context.isPersonalMain &&
    (context.surface === "chat" || context.surface === "new-chat") &&
    !context.authPending &&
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

const SETUP: V2OnboardingSetup = {
  kind: "onboarding_setup",
  version: V2_ONBOARDING_VERSION,
  cards: [
    {
      id: "connect-chats",
      title: "Connect Chats",
      summary: "Bring the conversations you choose into one private inbox.",
    },
    {
      id: "connect-agents",
      title: "Connect Agents",
      summary: "Give a claimed agent access to the Ditto memory you control.",
    },
    {
      id: "claim-handle",
      title: "Claim your @",
      summary: "Choose the handle people and shared work will recognize.",
    },
    {
      id: "enable-notifications",
      title: "Keep Ditto close",
      summary:
        "Let shared files and ongoing work reach you when Ditto is in the background.",
    },
  ],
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
        if (value === "completed" || value === "dismissed") {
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

export function activateV2Onboarding(uid: string): void {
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

export function isV2OnboardingActive(uid: string): boolean {
  return readStoredState(uid).active
}

export function isV2OnboardingCardResolved(
  uid: string,
  cardID: V2OnboardingCardID
): boolean {
  return readStoredState(uid).resolutions[cardID] !== undefined
}

export function hasUnresolvedV2OnboardingCards(uid: string): boolean {
  const state = readStoredState(uid)
  return (
    state.active &&
    SETUP.cards.some(
      (card) =>
        (card.id !== "enable-notifications" || isNativeIOSPlatform()) &&
        state.resolutions[card.id] === undefined
    )
  )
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

  const text = [
    "Welcome to Ditto!",
    "Ditto is a private operating system for chats, files, and friends across any platform.",
    "Any notification and task can be handled by your Ditto.",
    "**Let\u2019s get you set up!**",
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
