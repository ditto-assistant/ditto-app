/**
 * What Ditto says in Main during inbox-first setup, for the brand-new account
 * scenarios (`?scenario=new-user` / `empty`). Without it the setup chat stalls
 * at "Scanning your recent inbox now" because nothing lands in Main.
 *
 * Mirrors the backend:
 * - Scripted setup cards (`pkg/services/sysnotify/registry.go`, ModeCard):
 *   a `system_notification` pair whose input is the marker and whose output
 *   is the scripted text followed by a `ditto_card` part. Delivered the moment
 *   the app asks for one (POST /api/v5/onboarding/notifications).
 * - Ditto's reply to a new Gmail connection (`core.ReplyToAppConnection`):
 *   an `app_connected` pair whose input is "Connected Gmail · <account>".
 *   The real turn reads the inbox first, so it arrives after the setup card;
 *   here it lands after SIMULATED_INBOX_SCAN_MS. A live tab sees it on its
 *   next conversation refetch (`__dittoSimulator.refetchConversations()`).
 *
 * The default simulator account (Maya, established) never gets any of these.
 */
import type { ContentV2 } from "@/types/memory"
import { addSimulatorPartsConversation } from "../mockChatState"
import { SIMULATOR_EMAIL } from "../simulatorConfig"
import { isNewUserScenario } from "../simulatorScenario"

/** How long the simulated first inbox pass takes before Ditto answers. */
export const SIMULATED_INBOX_SCAN_MS = 6000

const card = (kind: string, data?: unknown): ContentV2 => ({
  type: "ditto_card",
  content: JSON.stringify(data === undefined ? { kind } : { kind, data }),
})

/** The scripted card kinds (backend sysnotify ModeCard), by kind id. */
const SETUP_CARDS: Record<
  string,
  { marker: string; text: string; card: ContentV2 }
> = {
  "onboarding.inbox_declined": {
    marker: "Skipped connecting an inbox",
    text: "No problem. Do you chat on any of these? I can help with your messages there too.",
    card: card("messaging_apps", {
      apps: ["telegram", "whatsapp", "slack", "discord", "groupme"],
    }),
  },
  "onboarding.encryption_offer": {
    marker: "Set up memory encryption",
    text: "Want to encrypt your memories with a passphrase? You'll get a recovery kit too, or you can skip this for now and turn it on later in Settings.",
    card: card("encryption_setup"),
  },
  "onboarding.encryption_skipped": {
    marker: "Skipped encryption setup",
    text: "No problem. You can set up memory encryption whenever you're ready.",
    card: card("encryption_setup"),
  },
}

const delivered = new Set<string>()

/**
 * Deliver a scripted setup card into Main, once per kind, as the backend
 * does. Returns whether this call created it (the route's `created`).
 */
export function deliverSimulatorSetupCard(kind: string): boolean {
  const entry = SETUP_CARDS[kind]
  if (!entry || !isNewUserScenario() || delivered.has(kind)) return false
  delivered.add(kind)
  const memory = addSimulatorPartsConversation(
    "main",
    [{ type: "text", content: entry.marker }],
    [{ type: "text", content: entry.text }, entry.card]
  )
  memory.messageOrigin = "system_notification"
  return true
}

/**
 * Ditto's first pass over a newly connected Gmail inbox: one line confirming
 * the connection, the findings with their evidence, and one concrete next
 * step that needs the person (backend `appConnectedPrompt`). Fictional mail.
 */
export const SIMULATED_GMAIL_FIRST_PASS = [
  `Gmail is connected as ${SIMULATOR_EMAIL}. Three things in your inbox need you this week:`,
  "",
  "- **Harbor & Pine wants the revised proposal by Thursday.** Leah wrote on Tuesday that their board meets Friday morning, and the pricing section she flagged still shows last quarter's rates.",
  "- **Sam asked to move Wednesday's design review.** He offered Thursday at 2 or Friday at 10, and nobody has answered him yet.",
  "- **Your studio insurance renews on the 15th.** Brightline sent the renewal quote on Monday and needs you to confirm the coverage before they can bill.",
  "",
  "Most useful next step: tell me which slot works for Sam, and I'll draft the reply for you to approve before it goes out.",
].join("\n")

let gmailReplyScheduled = false
let gmailReplyTimer: ReturnType<typeof setTimeout> | undefined
let appConnectedReplies = true

/**
 * Turn Ditto's reply to a new connection off (or back on) for this tab. A
 * recording whose story is not first-run setup (the Google Workspace demo)
 * turns it off so the first-session reply never lands beside its own answer.
 */
export function setSimulatorAppConnectedReplies(enabled: boolean): void {
  appConnectedReplies = enabled
  if (enabled || gmailReplyTimer === undefined) return
  // Off also drops a reply already waiting on its inbox pass.
  clearTimeout(gmailReplyTimer)
  gmailReplyTimer = undefined
  gmailReplyScheduled = false
}

/**
 * Queue Ditto's reply to the first Gmail connection of a brand-new account.
 * It lands in Main after the simulated inbox pass.
 */
export function scheduleSimulatorAppConnectedReply(slug: string): void {
  if (
    slug !== "gmail" ||
    !appConnectedReplies ||
    !isNewUserScenario() ||
    gmailReplyScheduled
  )
    return
  gmailReplyScheduled = true
  gmailReplyTimer = setTimeout(() => {
    gmailReplyTimer = undefined
    const memory = addSimulatorPartsConversation(
      "main",
      [{ type: "text", content: `Connected Gmail · ${SIMULATOR_EMAIL}` }],
      [{ type: "text", content: SIMULATED_GMAIL_FIRST_PASS }]
    )
    memory.messageOrigin = "app_connected"
  }, SIMULATED_INBOX_SCAN_MS)
}

/** Test-only: forget what was delivered. */
export function resetSimulatorFirstSessionSetup(): void {
  delivered.clear()
  // A reply still waiting on its inbox pass belongs to the account being reset.
  if (gmailReplyTimer !== undefined) clearTimeout(gmailReplyTimer)
  gmailReplyTimer = undefined
  gmailReplyScheduled = false
  appConnectedReplies = true
}
