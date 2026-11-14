/**
 * Dream Diff (GET /api/v5/dream-diff, POST .../run, POST .../items/:id/decision).
 * One changeset per simulator session. Accepting a merge, contradiction or
 * stale item marks the retired memories deleted, so their source links stop
 * opening, as they would after the real delete.
 * `?scenario=dream-diff-empty` starts with no changeset, to show the run path.
 */
import { simulatorScenario } from "../simulatorScenario"
import {
  dreamDiffDream,
  dreamDiffItemSeeds,
  dreamDiffSource,
} from "./dreamDiffFixtures"
import { markSimulatorPairDeleted } from "./memoryFixtures"
import { failure, reply, route } from "./router"

type SimItem = (typeof dreamDiffItemSeeds)[number] & {
  status: "pending" | "accepted" | "dismissed"
  retired: number
  decidedAt?: string
}

const retiredPairs = new Set<string>()
let changeset: { id: string; createdAt: string; items: SimItem[] } | null = null

/** Last night at 3:12 local time. */
const lastNight = () => {
  const at = new Date()
  at.setDate(at.getDate() - (at.getHours() < 3 ? 1 : 0))
  at.setHours(3, 12, 0, 0)
  return at.toISOString()
}

const createChangeset = () => ({
  id: "sim-dream-diff-1",
  createdAt: lastNight(),
  items: dreamDiffItemSeeds.map((seed) => ({
    ...seed,
    pairIDs: [...seed.pairIDs],
    status: "pending" as const,
    retired: 0,
  })),
})

const current = () => {
  if (changeset === null && simulatorScenario() !== "dream-diff-empty") {
    changeset = createChangeset()
  }
  return changeset
}

const itemView = (item: SimItem) => ({
  ...item,
  sources: item.pairIDs.map((pairID) =>
    retiredPairs.has(pairID)
      ? { pairID, text: "", missing: true }
      : dreamDiffSource(pairID)
  ),
})

const view = () => {
  const cs = current()
  if (!cs) return null
  const count = (kind: SimItem["kind"]) =>
    cs.items.filter((item) => item.kind === kind).length
  return {
    id: cs.id,
    createdAt: cs.createdAt,
    dream: dreamDiffDream,
    sampled: 48,
    counts: {
      merge: count("merge"),
      contradiction: count("contradiction"),
      stale: count("stale"),
      promote: count("promote"),
    },
    pending: cs.items.filter((item) => item.status === "pending").length,
    items: cs.items.map(itemView),
  }
}

const retireFor = (item: SimItem, keep: string | undefined) => {
  if (item.kind === "stale") return item.pairIDs
  if (item.kind === "promote") return []
  return item.pairIDs.filter((id) => id !== keep)
}

export const dreamDiffRoutes = [
  route("GET", "/api/v5/dream-diff", () => reply({ changeset: view() })),
  route("POST", "/api/v5/dream-diff/run", () => {
    const reused = changeset !== null
    if (!changeset) changeset = createChangeset()
    if (!reused) changeset.createdAt = new Date().toISOString()
    return reply({ changeset: view(), reused })
  }),
  route("POST", "/api/v5/dream-diff/items/:id/decision", ({ params, body }) => {
    const item = current()?.items.find((entry) => entry.id === params.id)
    if (!item) return failure(404, "That change is no longer available.")
    const decision = body.decision
    if (decision !== "accept" && decision !== "dismiss") {
      return failure(400, "Choose which memory to keep, then try again.")
    }
    if (item.status !== "pending") return reply({ item: itemView(item) })
    const keep =
      typeof body.keepPairID === "string" && body.keepPairID
        ? body.keepPairID
        : item.keepPairID
    if (
      decision === "accept" &&
      (item.kind === "merge" || item.kind === "contradiction") &&
      (!keep || !item.pairIDs.includes(keep))
    ) {
      return failure(400, "Choose which memory to keep, then try again.")
    }
    if (decision === "accept") {
      const retire = retireFor(item, keep)
      for (const pairID of retire) {
        retiredPairs.add(pairID)
        markSimulatorPairDeleted(pairID)
      }
      item.retired = retire.length
      if (keep) item.keepPairID = keep
    }
    item.status = decision === "accept" ? "accepted" : "dismissed"
    item.decidedAt = new Date().toISOString()
    return reply({ item: itemView(item) })
  }),
]
