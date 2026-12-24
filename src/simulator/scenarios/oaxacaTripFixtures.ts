/**
 * Fixtures for `?scenario=oaxaca-trip` (see oaxacaTrip.ts). Kept free of the
 * simulator's heavier modules so memoryFixtures.ts can read the memory
 * without an import cycle.
 *
 * Every person, address, id and link here is fictional.
 */
import { makeSimulatorMemory } from "../mockChatState"
import { simulatorScenario } from "../simulatorScenario"
import pageHTML from "./oaxacaTripPage.html?raw"
import { OAXACA_SHARE_URL } from "./oaxacaTripShare"

export { OAXACA_SHARE_URL }

export const OAXACA_TRIP_SCENARIO = "oaxaca-trip"

export const isOaxacaTripScenario = () =>
  simulatorScenario() === OAXACA_TRIP_SCENARIO

// ---------------------------------------------------------------------------
// Fixtures (fictional)
// ---------------------------------------------------------------------------

/** The only thing Maya says. */
export const OAXACA_PROMPT =
  "Make a page about the Oaxaca trip and send it to my friend."

/** The friend, as Google Messages names the conversation. */
export const OAXACA_FRIEND = "Theo"

/** The memory that holds the tradition. Nothing else mentions chocolate. */
export const OAXACA_MEMORY = {
  pairID: "sim-memory-oaxaca-theo",
  prompt:
    "I'm going to Oaxaca with my friend Theo next month. Our little tradition is hot chocolate after the market.",
  response:
    "Noted: Oaxaca with Theo, and hot chocolate after the market, like always.",
  timestamp: "2026-11-02T19:14:00.000Z",
} as const

export interface OaxacaEmail {
  messageId: string
  sender: string
  subject: string
  date: string
  body: string
}

const SCHOOL = "Casa Molcajete Cooking School"

/** Oldest first. Only the later one has the class's current time. */
export const OAXACA_EMAILS: readonly OaxacaEmail[] = [
  {
    messageId: "sim-mail-oaxaca-1",
    sender: SCHOOL,
    subject: "You're booked: Saturday cooking class",
    date: "2026-11-20T15:02:00.000Z",
    body: "Hi Maya, you and Theo are booked for Saturday's mole and tamales class. Class starts at 9:00 AM. See you in Oaxaca!",
  },
  {
    messageId: "sim-mail-oaxaca-2",
    sender: SCHOOL,
    subject: "Updated time: Saturday's class now starts at 10:30 AM",
    date: "2026-12-09T17:40:00.000Z",
    body: "Hi Maya, a quick change: Saturday's class now starts at 10:30 AM instead of 9:00 AM. Everything else stays the same. See you soon!",
  },
]

export const OAXACA_LATEST_EMAIL = OAXACA_EMAILS[OAXACA_EMAILS.length - 1]!

/** The saved page. Its id is a UUID because the page-link card requires one. */
export const OAXACA_PAGE = {
  id: "7b3e9c2a-4f1d-4e8b-9a6c-0d2f5e8a1c34",
  agentId: "main",
  path: "pages/oaxaca-weekend.html",
  title: "Oaxaca · Maya & Theo",
  html: pageHTML,
} as const

/** The text Ditto drafts for Theo; the link follows it. */
export const OAXACA_MESSAGE =
  "Made us a page for Oaxaca! The cooking class moved to 10:30, so there's still time for hot chocolate after the market."

/** The send text: the drafted message, then the exact approved URL. */
export const OAXACA_SEND_TEXT = `${OAXACA_MESSAGE}\n${OAXACA_SHARE_URL}`

/** The memory, as the memory viewer opens it. */
export const oaxacaTripMemories = () =>
  isOaxacaTripScenario()
    ? [
        makeSimulatorMemory(
          OAXACA_MEMORY.pairID,
          OAXACA_MEMORY.prompt,
          OAXACA_MEMORY.response,
          OAXACA_MEMORY.timestamp
        ),
      ]
    : []
