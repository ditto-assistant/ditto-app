import { describe, expect, it } from "vitest"
import { ConnectorMessageSchema } from "@/api/connectors"
import type { ConnectorPrivateThread } from "@/api/connectorPrivateThreads"
import { placeConnectorPrivateThreads } from "./connectorPrivateThreadPlacement"

const message = (id: string, sentAt: string) =>
  ConnectorMessageSchema.parse({ id, sentAt })
const card = (
  id: string,
  anchorMessageId: string | undefined,
  anchorSentAt: string | undefined
): ConnectorPrivateThread => ({
  id,
  connectorSessionId: "channel",
  anchorMessageId,
  anchorSentAt,
  createdAt: "2026-10-28T12:01:00Z",
})

const first = "2026-10-28T12:00:00Z"
const later = "2026-10-28T12:02:00Z"

describe("placeConnectorPrivateThreads", () => {
  it("keeps a card after its anchor as newer messages arrive", () => {
    const existing = card("thread-1", "b", first)
    const result = placeConnectorPrivateThreads(
      [message("c", later), message("b", first), message("a", first)],
      [existing],
      false
    )
    expect(result.after.get("b")).toEqual([existing])
    expect(result.after.has("c")).toBe(false)
  })

  it("uses the saved position if the anchor was deleted and holds unloaded older cards", () => {
    const deleted = card("deleted", "b", first)
    const older = card("older", "z", "2026-10-28T11:00:00Z")
    const rows = [message("a", first), message("c", first)]
    const partial = placeConnectorPrivateThreads(rows, [older, deleted], true)
    expect(partial.before).toEqual([])
    expect(partial.after.get("a")).toEqual([deleted])
    const complete = placeConnectorPrivateThreads(rows, [older, deleted], false)
    expect(complete.before).toEqual([older])
    expect(complete.after.get("a")).toEqual([deleted])
  })

  it("retains ordering when provider timestamps differ below one millisecond", () => {
    const earlier = "2026-10-28T12:00:00.000001Z"
    const later = "2026-10-28T12:00:00.000002Z"
    const anchored = card("thread", "z", earlier)
    const result = placeConnectorPrivateThreads(
      [message("a", later), message("z", earlier)],
      [anchored],
      false
    )
    expect(result.after.get("z")).toEqual([anchored])
    expect(result.after.has("a")).toBe(false)
  })

  it("preserves multiple threads at one anchor independently", () => {
    const firstCard = card("one", "a", first)
    const secondCard = card("two", "a", first)
    const result = placeConnectorPrivateThreads(
      [message("a", first)],
      [secondCard, firstCard],
      false
    )
    expect(result.after.get("a")?.map((thread) => thread.id)).toEqual([
      "one",
      "two",
    ])
  })
})
