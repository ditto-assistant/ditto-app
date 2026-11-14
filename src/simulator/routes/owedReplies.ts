/**
 * "Left on read" fixtures: the asks in the simulator's connected chats that
 * are still waiting on the simulated user. Session ids point at the same
 * connector threads the sidebar lists (mockChatState.ts), so "Open chat" lands
 * in a real simulator conversation, and two quotes are the very messages
 * those threads hold. Timestamps are relative to the wall clock so the ages
 * read the same whenever the simulator runs.
 */
import type { OwedReply, OwedReplyTone } from "@/api/owedReplies"
import { failure, reply, route } from "./router"

const hoursAgo = (hours: number): string =>
  new Date(Date.now() - hours * 3_600_000).toISOString()
const daysAgoAt = (days: number, hour: number, minute: number): string => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

type Fixture = Omit<OwedReply, "sentAt"> & { sentAt: () => string }

const fixtures: Fixture[] = [
  {
    id: "owed-sim-elena",
    sessionId: "external:slack-sim-frontend",
    messageId: "plat-sl-elena",
    provider: "slack",
    chatTitle: "#launch-week",
    kind: "question",
    status: "unanswered",
    person: { name: "Elena Sosa", id: "U-elena" },
    quote: "When can I screenshot it for the announcement thread?",
    gist: "Wants a time to screenshot the launch page",
    importance: 3,
    sentAt: () => daysAgoAt(3, 21, 55),
  },
  {
    id: "owed-sim-leo",
    sessionId: "external:telegram-sim-3",
    messageId: "plat-tg-leo",
    provider: "telegram",
    chatTitle: "Halcyon Capital",
    kind: "request",
    status: "unanswered",
    person: { name: "Leo Park", id: "U-leo-halcyon" },
    quote:
      "Could you send over the updated cap table before our Thursday call? Want to walk the partners through it.",
    gist: "Needs the updated cap table before Thursday",
    importance: 2,
    sentAt: () => daysAgoAt(9, 16, 20),
  },
  {
    id: "owed-sim-priya",
    sessionId: "external:telegram-sim-2",
    messageId: "plat-tg-priya",
    provider: "telegram",
    chatTitle: "Nova Robotics <> Ditto",
    kind: "question",
    status: "partly_answered",
    person: { name: "Priya Raman", id: "U-priya-nova" },
    quote:
      "Two things: does the API support webhooks, and is there an SLA for the enterprise tier?",
    gist: "You covered webhooks; the SLA question is still open",
    importance: 2,
    sentAt: () => daysAgoAt(5, 11, 40),
  },
  {
    id: "owed-sim-maya",
    sessionId: "external:telegram-sim-1",
    messageId: "plat-tg-preview",
    provider: "telegram",
    chatTitle: "Aurora Launch Crew",
    kind: "commitment",
    status: "unanswered",
    person: { name: "Maya Chen", id: "U-maya" },
    quote: "preview link by lunch",
    gist: "You promised Maya a preview link",
    importance: 2,
    sentAt: () => daysAgoAt(2, 9, 15),
  },
  {
    id: "owed-sim-pixelfox",
    sessionId: "external:discord-sim-general",
    messageId: "plat-dc-export",
    provider: "discord",
    chatTitle: "#community",
    kind: "question",
    status: "answered_by_other",
    person: { name: "pixelfox", id: "U-pixelfox" },
    quote:
      "@jordan_a is there a way to export my workflows so my team can use them?",
    gist: "starforge pointed at the docs; pixelfox asked you by name",
    importance: 1,
    sentAt: () => hoursAgo(20),
  },
  {
    id: "owed-sim-mira",
    sessionId: "external:telegram-sim-11",
    messageId: "plat-tg-mira",
    provider: "telegram",
    chatTitle: "Mira <> Ditto",
    kind: "question",
    status: "unanswered",
    person: { name: "Mira Okafor", id: "U-mira" },
    quote:
      "Free for coffee next week? I want to hear how the launch went, the good and the messy parts.",
    gist: "Coffee next week to talk about the launch",
    importance: 1,
    sentAt: () => daysAgoAt(6, 18, 5),
  },
]

/** Drafts in the simulated user's voice: lowercase, short, warm. */
const drafts: Record<
  string,
  Record<Exclude<OwedReplyTone, "">, string> & {
    base: string
  }
> = {
  "owed-sim-elena": {
    base: "sorry, missed this! textures land tonight, so tomorrow 10am is the safe window. i'll ping you the second it's ready",
    shorter: "tomorrow 10am works, i'll ping you",
    warmer:
      "oh no, missed this, sorry elena! textures land tonight so tomorrow 10am is the safe window. i'll ping you the second it's ready, can't wait to see the thread",
    more_detail:
      "sorry, missed this! textures land tonight, so tomorrow 10am is the safe window. use the dark mode variant, the light one still has the CTA contrast bug (#412). i'll ping you the second it's ready",
  },
  "owed-sim-leo": {
    base: "hey leo, here's the updated cap table [attach file]. the only change since last round is the new option pool. happy to walk through it thursday",
    shorter: "here you go [attach file], see you thursday",
    warmer:
      "hey leo, thanks for the nudge! here's the updated cap table [attach file]. only change since last round is the new option pool. looking forward to thursday",
    more_detail:
      "hey leo, here's the updated cap table [attach file]. the only change since last round is the expanded option pool (now 12%), and i modeled the SAFE conversions at the current cap. happy to walk the partners through it thursday",
  },
  "owed-sim-priya": {
    base: "and on the SLA: enterprise gets 99.9% uptime with a 4h response window. i can send the full doc if that helps",
    shorter: "SLA is 99.9% uptime, 4h response. doc on request",
    warmer:
      "and sorry, forgot your second question! enterprise gets 99.9% uptime with a 4h response window. happy to send the full doc or hop on a call",
    more_detail:
      "and on the SLA: enterprise gets 99.9% monthly uptime, a 4h first response for sev-1 issues and a named contact. i can send the full doc [link] if that helps",
  },
  "owed-sim-maya": {
    base: "preview's up: [preview link]. took longer than lunch, sorry! lmk if anything looks off",
    shorter: "preview: [preview link]",
    warmer:
      "preview's up: [preview link]. way past lunch, sorry maya! lmk if anything looks off and i'll fix it today",
    more_detail:
      "preview's up: [preview link]. status page and uptime widget are both wired, banner variant is in too. lmk if anything looks off",
  },
  "owed-sim-pixelfox": {
    base: "yep! open the workflow, hit share, and pick export. your team can import the file from their workflows tab",
    shorter: "share > export, then import from the workflows tab",
    warmer:
      "yep, and thanks starforge for the docs link! open the workflow, hit share, and pick export. your team can import the file from their workflows tab",
    more_detail:
      "yep! open the workflow, hit share, and pick export. it saves a .json your team can import from their workflows tab. connected apps don't come along, so each person reconnects their own",
  },
  "owed-sim-mira": {
    base: "yes! next week is good. tuesday or wednesday afternoon? and oh there's a lot to tell",
    shorter: "yes! tue or wed afternoon?",
    warmer:
      "yes please, i'd love that! tuesday or wednesday afternoon? there's so much to tell, the good and the messy",
    more_detail:
      "yes! next week is good. tuesday or wednesday afternoon, somewhere near the office? i'll bring the launch numbers",
  },
}

/** Lines the simulated user wrote across the connector fixtures. */
const STYLE_SAMPLES = 18

export const owedReplyRoutes = [
  route("GET", "/api/v5/owed-replies", () =>
    reply({
      items: fixtures.map(({ sentAt, ...item }) => ({
        ...item,
        sentAt: sentAt(),
      })),
      scannedThreads: 12,
      generatedAt: new Date().toISOString(),
      cached: false,
    })
  ),
  route("POST", "/api/v5/owed-replies/draft", ({ body }) => {
    const id = typeof body.id === "string" ? body.id : ""
    const entry = drafts[id]
    if (!entry)
      return failure(404, "That message is no longer in your recent chats.")
    const tone = typeof body.tone === "string" ? body.tone : ""
    const text =
      tone === "shorter" || tone === "warmer" || tone === "more_detail"
        ? entry[tone]
        : entry.base
    return reply({ text, styleSamples: STYLE_SAMPLES })
  }),
]
