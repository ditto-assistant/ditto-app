import { isSimulatorTermsName, type SimulatorTermsName } from "./termsState"
/**
 * Simulator account scenarios.
 *
 * The simulator's default account (Maya) is a long-established user: populated
 * Main history, a claimed handle, a connected Google account, an installed
 * Slack workspace. That is the right default for every other surface, but it
 * makes the first-run experience unreachable — onboarding only activates on an
 * empty personal Main.
 *
 * `?scenario=new-user` swaps the mocked account for a fresh one: no chats, no
 * handle, no Slack install, legacy Google disconnected. It has still accepted
 * the Terms and AI consent, and keeps some seeded connections and memories, so
 * the existing agent-chat harnesses can run on it.
 *
 * `?scenario=empty` is a COMPLETELY empty account, the state a real signup is
 * in one second after creating its login: Terms and AI consent not accepted,
 * no handle, no chats or threads, no memories, no connected apps (Composio,
 * GitHub, chat connectors), no onboarding record, no template journeys. It is
 * the scenario for first-run onboarding, and the one the team most often
 * forgets to test because every real account we use has data.
 *
 * `?scenario=workflow-from-chat` is Maya's account plus a thread whose last
 * turn is a long multi-step task with an open "save this as a workflow?"
 * offer, opened on launch (see scenarios/workflowFromChat.ts).
 *
 * `?scenario=workflow-recommendations` is Maya's account plus two suggested
 * workflows found across her chats, one of them in imported ChatGPT chats
 * (see scenarios/workflowRecommendations.ts).
 *
 * `?scenario=workflows-docs` is Maya's account with a short, realistic set of
 * workflows in place of the numbered rows the scroll harnesses use. It is the
 * account the docs screens of the Workflows page are captured from (see
 * simulator/scripts/generate-docs-screens.ts).
 *
 * `?scenario=workflows-docs-interactive` is that account plus a workflow that
 * asks questions, a run of it started from a chat and waiting for its
 * answers, and a guide. The docs screens of workflow questions, workflows in
 * chat, guides and skill import are captured from it (see
 * scenarios/workflowsDocs.ts).
 *
 * `?scenario=workflow-questions` is the `workflows-docs` account plus two
 * ready-made workflows that stop and ask questions, one of them waiting on its
 * scheduled run's question. The "Workflows that stop and ask you" demo video
 * is recorded from it (see scenarios/workflowQuestions.ts).
 *
 * `?scenario=large-account` is Maya's account plus 300 agents and 2,000
 * chats, 60 of them from today, for measuring the agent pane on a heavy
 * account (see scenarios/largeAccount.ts). Pair it with `?simLatency=300`.
 *
 * `?scenario=heavy-account` is the shape of the heaviest real account first
 * loads are measured against: 510 agents, 662 chats and 54 Telegram chats
 * with about 30,000 messages (see scenarios/heavyAccount.ts).
 * `?scenario=connector-heavy-account` is that account with its real agent
 * mix: 436 connector agents, 21 chat and 9 MCP agents, 783 chats.
 *
 * `?scenario=large-space-subnet` and `?scenario=large-space-ditto` add a
 * company space shaped like the real subnet / ditto spaces full of Ditto
 * Router data: `inference:*` endpoint agents with dozens of router sessions,
 * some thousands of turns long, and 99+ unread (see scenarios/largeSpace.ts
 * and docs/qa/large-space-scenarios.md). Open them with
 * `?graph=omniaura/ditto/subnet` or `?graph=omniaura/ditto`.
 *
 * `?scenario=wide-csv` is Maya's account plus a 12-column cue sheet with long
 * cells (`sim-wide-csv`), the shape of the wide spreadsheet in ditto-app#2104,
 * for measuring horizontal scrolling in the CSV preview
 * (see scenarios/wideCsv.ts and scripts/tests/simulator-wide-csv-layout.ts).
 *
 * `?scenario=share-memory` and `?scenario=share-memory-friend` are the two
 * sides of sharing a Space with one friend: Maya sharing her Personal Space
 * with Sam, and Sam subscribing to it and asking his own Ditto
 * (see scenarios/shareMemory.ts).
 *
 * `?scenario=x-repost-demo` is Maya's account for the "post once, share
 * everywhere" demo: Ditto writes an X post and posts it through the
 * connected-app approval card, then shares it to her Discord, Telegram,
 * Google Messages and WhatsApp chats, one send approval card per chat
 * (see scenarios/xRepostDemo.ts).
 *
 * `?scenario=oaxaca-trip` is Maya's account for the "One sentence to Oaxaca"
 * demo: a spoken request becomes a travel page from a memory and the latest
 * email, then an unlisted link sent to her friend Theo in Google Messages,
 * each step through its real approval card. Its dictation is scripted (see
 * scenarios/oaxacaTrip.ts and simulatorDictation.ts).
 *
 * `?scenario=publish-a-link` is Maya's account with a small set of personal
 * documents (newest: Oaxaca long-weekend trip plan) and no connected chat
 * apps, for the "Publish a link" demo video (.ditto/videos/publish-a-link).
 *
 * `?scenario=personality-read` is Maya's account before Ditto has read her
 * personality: Insights → Personality starts empty, and Start Analysis runs a
 * short job that completes with Big Five, DISC and MBTI results (see
 * scenarios/personalityRead.ts).
 *
 * `?scenario=novelty-search` is Maya's account with no Space subscriptions,
 * for the Novelty Search Space demo: she subscribes to
 * @heydittoai/novelty-search and asks her Ditto about episode 100
 * (see scenarios/noveltySearch.ts).
 *
 * `?scenario=agent-team-law` and `?scenario=agent-team-software` are a law firm
 * with a Space per client and a software company with dev and go-to-market
 * agents, for the "One team of agents" film (see scenarios/agentTeam.ts).
 *
 * The choice is persisted in sessionStorage so reloads and OAuth-style
 * redirects inside the tab keep the scenario.
 */

export type SimulatorScenario =
  | "default"
  | "new-user"
  | "empty"
  | "workflow-from-chat"
  | "workflow-recommendations"
  | "workflows-docs"
  | "workflows-docs-interactive"
  | "workflow-questions"
  | "workflow-decision"
  | "prompt-autocomplete"
  | "large-account"
  | "heavy-account"
  | "connector-heavy-account"
  | "large-space-subnet"
  | "large-space-ditto"
  | "large-space-20k"
  | "large-space-50k"
  | "wide-csv"
  | "share-memory"
  | "share-memory-friend"
  | "x-repost-demo"
  | "oaxaca-trip"
  | "publish-a-link"
  | "personality-read"
  | "novelty-search"
  | "agent-team-law"
  | "agent-team-software"

const SCENARIOS: readonly SimulatorScenario[] = [
  "default",
  "new-user",
  "empty",
  "workflow-from-chat",
  "workflow-recommendations",
  "workflows-docs",
  "workflows-docs-interactive",
  "workflow-questions",
  "workflow-decision",
  "prompt-autocomplete",
  "large-account",
  "heavy-account",
  "connector-heavy-account",
  "large-space-subnet",
  "large-space-ditto",
  "large-space-20k",
  "large-space-50k",
  "wide-csv",
  "share-memory",
  "share-memory-friend",
  "x-repost-demo",
  "oaxaca-trip",
  "publish-a-link",
  "personality-read",
  "novelty-search",
  "agent-team-law",
  "agent-team-software",
]

const isScenario = (value: string | null): value is SimulatorScenario =>
  !!value && (SCENARIOS as readonly string[]).includes(value)

const STORAGE_KEY = "ditto.simulator.scenario"

function readScenario(): SimulatorScenario {
  if (typeof window === "undefined") return "default"

  const fromQuery = new URLSearchParams(window.location.search).get("scenario")
  if (isScenario(fromQuery)) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, fromQuery)
    } catch {
      // Private-mode storage failures must not break the scenario for this load.
    }
    return fromQuery
  }

  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY)
    return isScenario(stored) ? stored : "default"
  } catch {
    return "default"
  }
}

let cached: SimulatorScenario | null = null

export function simulatorScenario(): SimulatorScenario {
  if (cached === null) cached = readScenario()
  return cached
}

const DEMO_KEY = "ditto.simulator.demo"
let demoCached: boolean | null = null

/**
 * `?demo`: recording a product video. Drops the 55 synthetic "Archive
 * assistant" agents that exist for directory pagination QA, so the sidebar
 * looks like a real account. Kept for the tab, like `?scenario`, because the
 * router can drop the query before fixtures are read.
 */
export function simulatorDemoMode(): boolean {
  if (demoCached !== null) return demoCached
  if (typeof window === "undefined") return (demoCached = false)
  const on = new URLSearchParams(window.location.search).has("demo")
  try {
    if (on) window.sessionStorage.setItem(DEMO_KEY, "1")
    demoCached = on || window.sessionStorage.getItem(DEMO_KEY) === "1"
  } catch {
    demoCached = on
  }
  return demoCached
}

/**
 * This load's Terms state: `?terms=never|outdated|current` (read once, not
 * kept, so a reload without it is the scenario's own state, as if the server
 * had kept an acceptance), else `never` for the `empty` account and `current`
 * for everyone else. `outdated` is an account that accepted an earlier
 * version and owes the current one.
 */
export function simulatorTermsState(): SimulatorTermsName {
  if (typeof window !== "undefined") {
    const fromQuery = new URLSearchParams(window.location.search).get("terms")
    if (isSimulatorTermsName(fromQuery)) return fromQuery
  }
  return isEmptyAccountScenario() ? "never" : "current"
}

/** A fresh account: `new-user`, or the completely `empty` one. */
export function isNewUserScenario(): boolean {
  const scenario = simulatorScenario()
  return scenario === "new-user" || scenario === "empty"
}

let cardAskCached: boolean | null = null

/**
 * `?scenario=new-user&cardAsk`: a fresh account that has just finished chat
 * setup, pays for nothing and has $0.98 of its free credits left, with
 * `onboarding_card_ask` on. Send one message and the card ask appears above
 * the composer after Ditto's reply (OnboardingBillingCard, DITTO-2144). Kept
 * for the page load, because the router can drop the query.
 */
export function isCardAskScenario(): boolean {
  if (typeof window === "undefined") return false
  cardAskCached ??= new URLSearchParams(window.location.search).has("cardAsk")
  return cardAskCached && isNewUserScenario()
}

/** Nothing accepted, connected or stored at all. */
export function isEmptyAccountScenario(): boolean {
  return simulatorScenario() === "empty"
}

/** Seeded trip plan & Ditto-only docs for the publish-a-link demo. */
export function isPublishALinkScenario(): boolean {
  return simulatorScenario() === "publish-a-link"
}

/** One of the accounts the Workflows docs screens are captured from. */
export function isWorkflowsDocsScenario(): boolean {
  const scenario = simulatorScenario()
  return (
    scenario === "workflows-docs" ||
    scenario === "workflows-docs-interactive" ||
    scenario === "workflow-questions"
  )
}

/** Test-only: re-read the scenario after mutating location/sessionStorage. */
export function resetSimulatorScenarioCache(): void {
  cardAskCached = null
  cached = null
  demoCached = null
}
