import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import type { ConversationalOnboardingStep } from "@/lib/conversationalOnboarding"

/**
 * How far an account has come through conversational onboarding
 * (DITTO-2775), and therefore how much of the shell it sees.
 *
 * Each stage opens once every step it lists is resolved (completed or
 * skipped) and every earlier stage is open. A slice that adds a step adds it
 * to the stage it belongs to, or adds a stage; `CHROME_STAGE` below says
 * which stage reveals each piece of chrome. Nothing else needs to change.
 */
export const ONBOARDING_STAGES = [
  // Before consent: only Ditto's chat, asking for it.
  { id: "consent", steps: [] },
  // Consent given: the chat itself, with its own controls.
  { id: "chat", steps: ["terms"] },
  // Email/calendar decided (plus chat apps if declined): navigation opens up.
  { id: "connect", steps: ["inbox", "messaging"] },
  // Encryption (or legacy agents) decided: the rest of the tools.
  { id: "agents", steps: ["encryption", "agents"] },
] as const satisfies readonly {
  id: string
  steps: readonly ConversationalOnboardingStep[]
}[]

export type OnboardingStage =
  | (typeof ONBOARDING_STAGES)[number]["id"]
  /** Setup is over (or the account was never in it): all chrome. */
  | "complete"

const STAGE_ORDER: readonly OnboardingStage[] = [
  ...ONBOARDING_STAGES.map((stage) => stage.id),
  "complete",
]

/** The pieces of shell chrome onboarding holds back. */
export type ShellChrome =
  /** The notifications bell (the activity island). */
  | "notifications"
  /** Search this chat and chat details, in a chat's header. */
  | "chat-tools"
  /** The sidebar: the desktop pane and its fold controls, the phone menu. */
  | "sidebar"
  /** Home, Search Ditto, and the phone's chat menu. */
  | "navigation"
  /** Temporary chat and live mode. */
  | "tools"
  /** The Space switcher ("Personal Space"). */
  | "workspace"
  /**
   * Every way into Settings: the sidebar's Settings and Connect apps, the
   * account menu, the launcher's Connect apps (DITTO-2778).
   */
  | "settings"

/** The stage at which each piece of chrome appears. */
export const CHROME_STAGE: Readonly<Record<ShellChrome, OnboardingStage>> = {
  notifications: "chat",
  "chat-tools": "chat",
  sidebar: "connect",
  navigation: "connect",
  tools: "agents",
  workspace: "complete",
  settings: "complete",
}

const resolved = (
  steps: Readonly<Record<string, OnboardingStepResolution>>,
  id: string
) => steps[id] === "completed" || steps[id] === "skipped"

/** Map an account's consent and setup record to its stage. */
export function onboardingStage(input: {
  /** In conversational onboarding at all (see inConversationalOnboarding). */
  inOnboarding: boolean
  /** Both the Terms and AI processing are on record. */
  consented: boolean
  steps: Readonly<Record<string, OnboardingStepResolution>>
  /** Completed or dismissed. */
  finished: boolean
}): OnboardingStage {
  if (!input.inOnboarding || input.finished) return "complete"
  if (!input.consented) return "consent"
  let stage: OnboardingStage = "consent"
  for (const candidate of ONBOARDING_STAGES) {
    // Consent is recorded (checked above), so it stands in for the chat
    // stage's Terms step even when that step's write failed; later recorded
    // decisions can still reveal their chrome.
    let satisfied = false
    switch (candidate.id) {
      case "consent":
      case "chat":
        satisfied = true
        break
      case "connect":
        // Messaging is only on the path when Gmail/Calendar was declined.
        satisfied =
          resolved(input.steps, "inbox") &&
          (input.steps.inbox !== "skipped" ||
            resolved(input.steps, "messaging"))
        break
      case "agents":
        // Optional memory encryption finishes the two-step setup; legacy
        // accounts mid-setup that resolved agents also advance cleanly.
        satisfied =
          resolved(input.steps, "encryption") || resolved(input.steps, "agents")
        break
    }
    if (!satisfied) break
    stage = candidate.id
  }
  // Consent is recorded even when the Terms step's own write is still on its
  // way (or failed): the chat is open either way.
  return stage === "consent" ? "chat" : stage
}

/** Whether a piece of chrome shows at a stage. */
export function chromeShows(stage: OnboardingStage, chrome: ShellChrome) {
  return STAGE_ORDER.indexOf(stage) >= STAGE_ORDER.indexOf(CHROME_STAGE[chrome])
}

/** The chrome a move from one stage to another reveals. */
export function chromeRevealed(
  from: OnboardingStage,
  to: OnboardingStage
): ShellChrome[] {
  return (Object.keys(CHROME_STAGE) as ShellChrome[]).filter(
    (chrome) => !chromeShows(from, chrome) && chromeShows(to, chrome)
  )
}
