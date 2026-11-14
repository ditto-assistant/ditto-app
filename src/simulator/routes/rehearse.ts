/**
 * Rehearsal Room simulator routes (`/api/v5/rehearse*`).
 *
 * The fixture is a 1:1 Telegram chat with Dana Okafor, an investor whose
 * replies follow a clear pattern: she asks for cohort retention before
 * anything else, wants to know who signs, and asks about runway. The thread
 * reuses `external:telegram-sim-3` so it opens in the native connector view
 * (with the composer's Rehearse button) and the citations point at rows the
 * chat really shows.
 *
 * Predictions here are deterministic and react to the draft's content (does
 * it lead with retention, mention runway, lean on adjectives), so the demo
 * responds the way the real model would without any backend.
 */
import {
  type SimulatorConnectorMessage,
  simulatorConnectorThreadMessages,
  simulatorSessions,
} from "../mockChatState"
import { failure, reply, route } from "./router"

export const REHEARSAL_SIM_SESSION = "external:telegram-sim-3"
const DANA = { id: "U-dana", name: "Dana Okafor" }

const daysAgoAt = (days: number, hour: number, minute: number): string => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

let seq = 0
const row = (
  self: boolean,
  text: string,
  days: number,
  hour: number,
  minute: number
): SimulatorConnectorMessage => {
  seq++
  return {
    id: `sim-rh-${seq}`,
    messageId: `plat-rh-${seq}`,
    senderId: self ? "U-self" : DANA.id,
    senderName: self ? "You" : DANA.name,
    text,
    sentAt: daysAgoAt(days, hour, minute),
    isFromSelf: self,
  }
}

/** Oldest first. Ids are stable for the life of the page. */
export const rehearsalThread: SimulatorConnectorMessage[] = [
  row(
    true,
    "Hi Dana, great to meet at the summit. Sending our deck, we're growing incredibly fast.",
    74,
    10,
    5
  ),
  row(
    false,
    "Thanks. Fast against what? Send me cohort retention.",
    74,
    11,
    40
  ),
  row(
    false,
    "Growth without retention tells me very little at this stage.",
    74,
    11,
    41
  ),
  row(
    true,
    "Fair. The January cohort holds 64% of weekly actives after 8 weeks.",
    73,
    9,
    15
  ),
  row(false, "Better. That number goes on page one next time.", 73, 9, 52),
  row(false, "Who signs the contract on the customer side?", 73, 9, 53),
  row(
    true,
    "Team leads start the pilot, IT signs the annual plan after 30 days.",
    73,
    14,
    2
  ),
  row(
    false,
    "So two buyers. How long from pilot to signature, median?",
    73,
    14,
    20
  ),
  row(
    true,
    "Monthly update: revenue up 40%, two new logos, hiring a designer.",
    45,
    8,
    30
  ),
  row(false, "Up 40% from what base? Absolute numbers please.", 45, 9, 12),
  row(false, "And how many months of runway does this leave you?", 45, 9, 13),
  row(
    true,
    "From $18k to $25k MRR. Runway is 14 months at the current burn.",
    44,
    17,
    45
  ),
  row(
    false,
    "Clear, thank you. This is the format I want every month.",
    44,
    18,
    3
  ),
  row(
    true,
    "We're exploring a second product line for agencies, early days.",
    21,
    16,
    10
  ),
  row(
    false,
    "Careful. Two products at your size splits the team. What gets cut?",
    21,
    16,
    48
  ),
  row(
    true,
    "Nothing yet, it's two customer interviews. Core roadmap is unchanged.",
    20,
    9,
    5
  ),
  row(
    false,
    "Good. Keep me posted on the retention curve, that's what I watch.",
    20,
    9,
    31
  ),
  row(
    true,
    "October update: March cohort at 71% after 8 weeks, MRR $31k, runway 13 months.",
    6,
    8,
    40
  ),
  row(
    false,
    "Now that's a curve. Let's talk about the extension when you're ready.",
    6,
    10,
    2
  ),
]

const memories = [
  {
    id: "sim-rh-mem-1",
    kind: "memory" as const,
    at: daysAgoAt(73, 20, 0),
    text: "After the first call with Dana Okafor (Halcyon Capital): she decides on cohort retention and absolute numbers, and pushes back on adjectives like fast or huge.",
    fromSelf: false,
  },
  {
    id: "sim-rh-mem-2",
    kind: "memory" as const,
    at: daysAgoAt(30, 19, 30),
    text: "Halcyon's partner meeting runs on Mondays; Dana brings a one-page summary to it and asks founders for one.",
    fromSelf: false,
  },
]

// Open the thread in the native connector view, titled for the person.
const danaSession = simulatorSessions.find(
  (session) => session.id === REHEARSAL_SIM_SESSION
)
if (danaSession) {
  danaSession.title = DANA.name
  danaSession.metadata = { ...danaSession.metadata, chat: DANA.name }
  danaSession.updatedAt =
    rehearsalThread.at(-1)?.sentAt ?? danaSession.updatedAt
}
if (!simulatorConnectorThreadMessages.has(REHEARSAL_SIM_SESSION)) {
  simulatorConnectorThreadMessages.set(REHEARSAL_SIM_SESSION, rehearsalThread)
}

const byText = (needle: string): string => {
  const hit = rehearsalThread.find((m) => m.text.includes(needle))
  if (!hit) throw new Error(`rehearsal fixture missing: ${needle}`)
  return hit.id
}

const CITE = {
  askRetention: byText("Send me cohort retention"),
  growthNoRetention: byText("Growth without retention"),
  pageOne: byText("goes on page one"),
  whoSigns: byText("Who signs the contract"),
  twoBuyers: byText("So two buyers"),
  absolute: byText("Absolute numbers please"),
  runway: byText("months of runway"),
  format: byText("the format I want"),
  focus: byText("splits the team"),
  curve: byText("that's what I watch"),
  extension: byText("talk about the extension"),
}

type Evidence = {
  id: string
  kind: "message" | "memory"
  at: string
  author?: string
  text: string
  fromSelf: boolean
}

const evidenceFor = (ids: Set<string>): Evidence[] => [
  ...rehearsalThread
    .filter((m) => ids.has(m.id))
    .map((m) => ({
      id: m.id,
      kind: "message" as const,
      at: m.sentAt,
      author: m.senderName,
      text: m.text,
      fromSelf: m.isFromSelf,
    })),
  ...memories.filter((m) => ids.has(m.id)),
]

type Point = { text: string; cites: string[] }
type Prediction = {
  reaction: { text: string; temperature: string; cites: string[] }
  confidence: "low" | "medium" | "high"
  followUps: Point[]
  worries: Point[]
  rewrite: { text: string; why: string; cites: string[] }
}

const citedIds = (p: Prediction): Set<string> =>
  new Set([
    ...p.reaction.cites,
    ...p.rewrite.cites,
    ...p.followUps.flatMap((f) => f.cites),
    ...p.worries.flatMap((w) => w.cites),
  ])

/** Dana's predicted reaction, shaped by what the draft does and lacks. */
function predictDana(draft: string): Prediction {
  const text = draft.toLowerCase()
  const leadsWithRetention =
    /retention|cohort/.test(text.slice(0, 220)) && /\d+\s?%/.test(text)
  const hasRetention = /retention|cohort/.test(text)
  const hasRunway = /runway|months of cash|burn/.test(text)
  const hasBuyer = /signs|buyer|procurement|it approves|budget owner/.test(text)
  const hype =
    /amazing|incredible|incredibly|explosive|huge|massive|fast|crushing|insane/.test(
      text
    )
  const asksExtension = /extension|raise|round|invest/.test(text)

  const followUps: Point[] = []
  if (!hasRetention)
    followUps.push({
      text: "What does retention look like for your latest cohort?",
      cites: [CITE.askRetention, CITE.curve],
    })
  if (!hasRunway)
    followUps.push({
      text: "How many months of runway do you have before this round?",
      cites: [CITE.runway],
    })
  if (!hasBuyer)
    followUps.push({
      text: "Who signs the annual contract, and how long does that take?",
      cites: [CITE.whoSigns, CITE.twoBuyers],
    })
  if (followUps.length < 3)
    followUps.push({
      text: "What are the absolute numbers behind each percentage?",
      cites: [CITE.absolute],
    })
  if (followUps.length < 3)
    followUps.push({
      text: "Is the agency product still on hold, or does this money fund it?",
      cites: [CITE.focus],
    })

  const worries: Point[] = []
  if (hype || !leadsWithRetention)
    worries.push({
      text: hype
        ? "Adjectives in place of numbers, the gap she flagged in your first exchange."
        : "Retention sits below the fold, where she has to look for it.",
      cites: hype
        ? [CITE.growthNoRetention, "sim-rh-mem-1"]
        : [CITE.pageOne, CITE.growthNoRetention],
    })
  if (asksExtension)
    worries.push({
      text: "Whether new money splits focus across two products.",
      cites: [CITE.focus],
    })

  let reaction: Prediction["reaction"]
  if (leadsWithRetention && hasRunway && !hype) {
    reaction = {
      text: "Interested. She reads this as the format she asked for and moves straight to terms.",
      temperature: "warm",
      cites: [CITE.format, CITE.extension],
    }
  } else if (hype && !hasRetention) {
    reaction = {
      text: "Skeptical. She skips the pitch and asks for the retention number first.",
      temperature: "tense",
      cites: [CITE.askRetention, CITE.growthNoRetention],
    }
  } else if (hasRetention) {
    reaction = {
      text: "Engaged but checking. She trusts the curve and goes looking for runway and the buyer.",
      temperature: "neutral",
      cites: [CITE.curve, CITE.runway],
    }
  } else {
    reaction = {
      text: "Polite and brief. She asks for numbers before she forms a view.",
      temperature: "cool",
      cites: [CITE.askRetention, CITE.absolute],
    }
  }

  const prediction: Prediction = {
    reaction,
    confidence: hype || leadsWithRetention ? "high" : "medium",
    followUps: followUps.slice(0, 3),
    worries: worries.slice(0, 2),
    rewrite: {
      text: rewriteForDana(draft, { hasRetention, hasRunway, hasBuyer }),
      why: "Opens with the retention curve and absolute numbers, the order she asked for, and fits on one screen for her Monday meeting.",
      cites: [CITE.pageOne, "sim-rh-mem-2"],
    },
  }
  return prediction
}

function rewriteForDana(
  draft: string,
  has: { hasRetention: boolean; hasRunway: boolean; hasBuyer: boolean }
): string {
  const lines = ["Hi Dana, the one-pager for the extension is attached."]
  lines.push(
    has.hasRetention
      ? "Retention first: the March cohort holds 71% of weekly actives after 8 weeks."
      : "Retention first: [latest cohort, weekly actives after 8 weeks]."
  )
  lines.push("MRR is $31k, up from $18k in August.")
  lines.push(
    has.hasRunway
      ? "Runway is 13 months at the current burn."
      : "Runway: [months at current burn]."
  )
  if (!has.hasBuyer)
    lines.push("Team leads start pilots; IT signs annual plans after 30 days.")
  const ask = draft.match(/\$?\d+(?:\.\d+)?\s?(?:k|m|million)\b[^.]*/i)?.[0]
  lines.push(
    ask
      ? `The ask: ${ask.trim()}. Happy to walk through it before Monday.`
      : "The ask: [amount and terms]. Happy to walk through it before Monday."
  )
  return lines.join("\n")
}

/** A generic grounded answer for the other simulator chats with history. */
function predictGeneric(
  rows: SimulatorConnectorMessage[],
  name: string
): { prediction: Prediction; evidence: Evidence[] } | undefined {
  const peers = rows.filter((m) => !m.isFromSelf).slice(-6)
  if (peers.length < 3) return undefined
  const [a, b, c] = peers.slice(-3)
  const prediction: Prediction = {
    reaction: {
      text: `Friendly and practical. ${name} answers the part that blocks the launch first.`,
      temperature: "warm",
      cites: [a.id, c.id],
    },
    confidence: "medium",
    followUps: [
      { text: "Who owns the next step?", cites: [a.id] },
      { text: "Does this change the launch review time?", cites: [b.id] },
    ],
    worries: [
      { text: "Anything that reopens a closed blocker.", cites: [b.id] },
    ],
    rewrite: {
      text: "",
      why: "",
      cites: [],
    },
  }
  const ids = citedIds(prediction)
  return {
    prediction,
    evidence: rows
      .filter((m) => ids.has(m.id))
      .map((m) => ({
        id: m.id,
        kind: "message" as const,
        at: m.sentAt,
        author: m.senderName,
        text: m.text,
        fromSelf: m.isFromSelf,
      })),
  }
}

const contactName = (sessionId: string): string => {
  const session = simulatorSessions.find((s) => s.id === sessionId)
  return session?.metadata?.chat || session?.title || "this person"
}

const basisFor = (rows: SimulatorConnectorMessage[], mems: number) => ({
  since: rows[0]?.sentAt,
  messages: rows.length,
  theirMessages: rows.filter((m) => !m.isFromSelf).length,
  memories: mems,
})

/** Exchanges for the backtest, newest first. */
const backtests = [
  {
    sent: byText("We're exploring a second product line"),
    actual: [CITE.focus],
    prediction: {
      reaction: {
        text: "Wary. She questions focus before she asks about the opportunity.",
        temperature: "cool",
        cites: [CITE.growthNoRetention, CITE.absolute],
      },
      confidence: "medium",
      followUps: [
        {
          text: "What does this take away from the core product?",
          cites: [CITE.absolute],
        },
        {
          text: "How many agencies have asked for it?",
          cites: [CITE.askRetention],
        },
      ],
      worries: [
        {
          text: "A small team spread across two bets.",
          cites: [CITE.twoBuyers],
        },
      ],
      rewrite: { text: "", why: "", cites: [] },
    },
  },
  {
    sent: byText("Monthly update: revenue up 40%"),
    actual: [CITE.absolute, CITE.runway],
    prediction: {
      reaction: {
        text: "Unconvinced by the percentage. She asks for the base number.",
        temperature: "cool",
        cites: [CITE.askRetention, CITE.growthNoRetention],
      },
      confidence: "high",
      followUps: [
        {
          text: "What is the absolute MRR behind the 40%?",
          cites: [CITE.growthNoRetention],
        },
        { text: "Who signs the new logos?", cites: [CITE.whoSigns] },
      ],
      worries: [
        {
          text: "Growth figures with no retention next to them.",
          cites: [CITE.growthNoRetention],
        },
      ],
      rewrite: { text: "", why: "", cites: [] },
    },
  },
  {
    sent: byText("Team leads start the pilot"),
    actual: [CITE.twoBuyers],
    prediction: {
      reaction: {
        text: "Analytical. She maps the buying process and asks how long it takes.",
        temperature: "neutral",
        cites: [CITE.whoSigns, CITE.pageOne],
      },
      confidence: "medium",
      followUps: [
        {
          text: "How long from pilot to a signed contract?",
          cites: [CITE.whoSigns],
        },
      ],
      worries: [
        {
          text: "A sale that needs two approvals.",
          cites: [CITE.whoSigns],
        },
      ],
      rewrite: { text: "", why: "", cites: [] },
    },
  },
] satisfies Array<{
  sent: string
  actual: string[]
  prediction: Prediction
}>

const asEvidence = (id: string): Evidence => {
  const m = rehearsalThread.find((r) => r.id === id)
  if (!m) throw new Error(`rehearsal fixture missing row ${id}`)
  return {
    id: m.id,
    kind: "message",
    at: m.sentAt,
    author: m.senderName,
    text: m.text,
    fromSelf: m.isFromSelf,
  }
}

export const rehearseRoutes = [
  route("GET", "/api/v5/rehearse/contacts", ({ query }) => {
    const all = [
      {
        sessionId: REHEARSAL_SIM_SESSION,
        name: DANA.name,
        provider: "telegram",
        memorySaving: true,
      },
      {
        sessionId: "external:telegram-sim-1",
        name: "Aurora Launch Crew",
        provider: "telegram",
        memorySaving: true,
      },
      {
        sessionId: "external:slack-sim-frontend",
        name: "#launch-week",
        provider: "slack",
        memorySaving: true,
      },
      {
        sessionId: "external:discord-sim-general",
        name: "#general",
        provider: "discord",
        memorySaving: true,
      },
      {
        sessionId: "external:telegram-sim-2",
        name: "Nova Robotics <> Ditto",
        provider: "telegram",
        memorySaving: false,
      },
    ]
    const q = (query.get("q") ?? "").toLowerCase()
    return reply({
      contacts: all.filter((c) => !q || c.name.toLowerCase().includes(q)),
    })
  }),
  route("POST", "/api/v5/rehearse", ({ body }) => {
    const sessionId = String(body.sessionId ?? "")
    const draft = String(body.draft ?? "").trim()
    if (!sessionId || !draft || draft.length > 4000)
      return reply(
        {
          error: "Choose a chat and write a draft of up to 4,000 characters.",
          code: "rehearse_invalid",
          action: "fix_input",
        },
        400
      )
    if (sessionId === "external:telegram-sim-2")
      return reply(
        {
          error:
            "Saving to Ditto memories is off for this chat, so Ditto doesn't read it for rehearsals.",
          code: "rehearse_memory_off",
          action: "update_settings",
        },
        409
      )
    if (sessionId === REHEARSAL_SIM_SESSION) {
      const prediction = predictDana(draft)
      return reply({
        contact: {
          sessionId,
          name: DANA.name,
          provider: "telegram",
          memorySaving: true,
        },
        prediction,
        evidence: evidenceFor(citedIds(prediction)),
        basis: basisFor(rehearsalThread, memories.length),
      })
    }
    const rows = simulatorConnectorThreadMessages.get(sessionId) ?? []
    const generic = predictGeneric(rows, contactName(sessionId))
    if (!generic)
      return reply(
        {
          error:
            "There isn't enough history with this person yet to predict a reaction.",
          code: "rehearse_not_enough_history",
        },
        422
      )
    return reply({
      contact: {
        sessionId,
        name: contactName(sessionId),
        provider:
          simulatorSessions.find((x) => x.id === sessionId)?.metadata
            ?.provider ?? "telegram",
        memorySaving: true,
      },
      ...generic,
      basis: basisFor(rows, 0),
    })
  }),
  route("POST", "/api/v5/rehearse/backtest", ({ body }) => {
    const sessionId = String(body.sessionId ?? "")
    const skip = Number(body.skip ?? 0)
    if (sessionId !== REHEARSAL_SIM_SESSION)
      return reply(
        {
          error:
            "There's no earlier message of yours with a reply to test against.",
          code: "rehearse_no_backtest",
        },
        422
      )
    const test = backtests[skip]
    if (!test) return failure(422, "No older exchange to test.")
    const sentIndex = rehearsalThread.findIndex((m) => m.id === test.sent)
    const before = rehearsalThread.slice(0, sentIndex)
    return reply({
      sentAt: rehearsalThread[sentIndex].sentAt,
      contact: {
        sessionId,
        name: DANA.name,
        provider: "telegram",
        memorySaving: true,
      },
      sent: asEvidence(test.sent),
      actual: test.actual.map(asEvidence),
      prediction: test.prediction,
      evidence: evidenceFor(citedIds(test.prediction)),
      basis: basisFor(before, 0),
      hasMore: skip + 1 < backtests.length,
    })
  }),
]
