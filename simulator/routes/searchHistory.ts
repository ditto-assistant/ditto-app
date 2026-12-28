import { route } from "../lib/router"

/**
 * V2 Search history.
 *
 * Seeded rather than empty: the simulator has no model behind it, so a history
 * that only fills as you search would leave the Search surface's left rail
 * looking identical to the `gen_ui` flag being off.
 */
interface SimulatorSearchHistoryEntry {
  id: string
  query: string
  uiId: string
  kgId: string
  createdAt: string
  card: unknown
}

function searchCard(uiId: string, title: string, body: string) {
  return {
    kind: "gen_ui",
    version: "1",
    uiId,
    placement: "inline",
    presentation: "status",
    state: "complete",
    eyebrow: "SEARCH",
    title,
    summary: "",
    sections: [{ type: "text", title: "Answer", body, items: [] }],
    actions: [],
  }
}

let searchHistory: SimulatorSearchHistoryEntry[] = [
  {
    id: "sh-launch-plan",
    query: "launch plan",
    uiId: "call_sh_launch_plan",
    kgId: "",
    createdAt: "2026-08-29T16:05:00.000Z",
    card: searchCard(
      "call_sh_launch_plan",
      "About “launch plan”",
      "The direction was agreed in #launch-room on Tuesday, the working doc lives in plans/launch-partner-checklist.md, and the Beta Testers group still has two open questions waiting on an answer."
    ),
  },
  {
    id: "sh-standup",
    query: "what did I decide about the standup format",
    uiId: "call_sh_standup",
    kgId: "",
    createdAt: "2026-08-29T15:12:00.000Z",
    card: searchCard(
      "call_sh_standup",
      "Standup format",
      "You moved standup to async on Tuesdays and Thursdays, keeping Monday live for planning."
    ),
  },
  {
    id: "sh-invoices",
    query: "where are the Q2 invoices",
    uiId: "call_sh_invoices",
    kgId: "",
    createdAt: "2026-08-29T11:40:00.000Z",
    card: searchCard(
      "call_sh_invoices",
      "Q2 invoices",
      "They are in Files under finance/2026-q2, alongside the reconciliation notes."
    ),
  },
  {
    id: "sh-onboarding",
    query: "who owns partner onboarding",
    uiId: "call_sh_onboarding",
    kgId: "",
    createdAt: "2026-08-28T18:20:00.000Z",
    card: searchCard(
      "call_sh_onboarding",
      "Partner onboarding owner",
      "Priya picked it up after the Meridian Labs kickoff; Marcus covers the technical walkthrough."
    ),
  },
  {
    id: "sh-pricing",
    query: "pricing feedback from beta testers",
    uiId: "call_sh_pricing",
    kgId: "",
    createdAt: "2026-08-28T09:05:00.000Z",
    card: searchCard(
      "call_sh_pricing",
      "Pricing feedback",
      "Three testers asked for a flat team plan; two said per-seat was fine if usage rolled over."
    ),
  },
]

/** "" and "main" are the same scope: the user's main KG. */
function scopeOf(url: URL): string {
  const graph = url.searchParams.get("graph") ?? ""
  return graph === "main" ? "" : graph
}

export function registerSearchHistoryRoutes() {
  route("GET", "/api/v5/search-history", (_req, url) =>
    Response.json({
      items: searchHistory.filter((entry) => entry.kgId === scopeOf(url)),
    })
  )

  route("DELETE", "/api/v5/search-history/:id", (_req, _url, params) => {
    searchHistory = searchHistory.filter((entry) => entry.id !== params.id)
    return Response.json({ ok: true })
  })

  route("DELETE", "/api/v5/search-history", (_req, url) => {
    const scope = scopeOf(url)
    const before = searchHistory.length
    searchHistory = searchHistory.filter((entry) => entry.kgId !== scope)
    return Response.json({ deleted: before - searchHistory.length })
  })

  // Settings › Search history: clears the Personal Space only.
  route("DELETE", "/api/v5/users/:userId/search-history", () => {
    const before = searchHistory.length
    searchHistory = searchHistory.filter((entry) => entry.kgId !== "")
    return Response.json({ deleted: before - searchHistory.length })
  })
}
