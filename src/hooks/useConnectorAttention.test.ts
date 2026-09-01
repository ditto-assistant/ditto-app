import { describe, expect, it } from "vitest"
import type { Connection } from "@/api/connectors"
import {
  connectionLabel,
  connectionsNeedingAttention,
  reconcileAttention,
} from "./useConnectorAttention"

const connection = (over: Partial<Connection>): Connection =>
  ({
    id: "c1",
    provider: "telegram",
    displayName: "",
    status: "active",
    ...over,
  }) as Connection

describe("connectionsNeedingAttention", () => {
  it("selects a live connection that broke", () => {
    const got = connectionsNeedingAttention([connection({ status: "error" })])
    expect(got).toHaveLength(1)
  })

  // The bell must not cry wolf on states the user already understands.
  it("ignores a connection the user turned off", () => {
    expect(
      connectionsNeedingAttention([connection({ status: "disconnected" })])
    ).toHaveLength(0)
  })

  it("ignores one that is mid-connect", () => {
    expect(
      connectionsNeedingAttention([connection({ status: "pending" })])
    ).toHaveLength(0)
  })

  it("ignores a healthy connection", () => {
    expect(
      connectionsNeedingAttention([connection({ status: "active" })])
    ).toHaveLength(0)
  })

  it("picks only the broken ones out of a mixed list", () => {
    const got = connectionsNeedingAttention([
      connection({ provider: "telegram", status: "error" }),
      connection({ provider: "slack", status: "active" }),
      connection({ provider: "discord", status: "error" }),
      connection({ provider: "gmail", status: "pending" }),
    ])
    expect(got.map((c) => c.provider)).toEqual(["telegram", "discord"])
  })

  it("an empty list is not an error state", () => {
    // A failed poll resolves to [] rather than rejecting, so this is the shape
    // a network failure takes — it must never look like a broken connector.
    expect(connectionsNeedingAttention([])).toHaveLength(0)
  })
})

describe("connectionLabel", () => {
  it("prefers the name the user would recognise", () => {
    expect(
      connectionLabel(
        connection({ displayName: "Work Slack", provider: "slack" })
      )
    ).toBe("Work Slack")
  })

  it("falls back to the provider when unnamed", () => {
    expect(
      connectionLabel(connection({ displayName: "", provider: "telegram" }))
    ).toBe("telegram")
  })

  it("treats a whitespace-only name as unnamed", () => {
    expect(
      connectionLabel(connection({ displayName: "   ", provider: "slack" }))
    ).toBe("slack")
  })
})

// Clearing is the half most likely to rot. A row that appears is obvious in
// testing; a row that fails to disappear after the user fixes their connector
// is invisible until someone reports a stuck bell.
describe("reconcileAttention", () => {
  it("clears a connector that recovered", () => {
    const { clear } = reconcileAttention(new Set(["slack"]), [])
    expect(clear).toEqual(["slack"])
  })

  it("keeps one that is still broken", () => {
    const { clear } = reconcileAttention(new Set(["slack"]), ["slack"])
    expect(clear).toEqual([])
  })

  it("clears only the recovered one when several were broken", () => {
    const { clear, raise } = reconcileAttention(
      new Set(["slack", "telegram"]),
      ["telegram"]
    )
    expect(clear).toEqual(["slack"])
    expect(raise).toEqual(["telegram"])
  })

  it("raises a newly broken connector", () => {
    const { raise, clear } = reconcileAttention(new Set(), ["discord"])
    expect(raise).toEqual(["discord"])
    expect(clear).toEqual([])
  })

  // Re-raising the same provider is what keeps the row updating in place
  // instead of stacking a duplicate on every poll.
  it("re-raises a still-broken connector so the row updates in place", () => {
    const { raise } = reconcileAttention(new Set(["slack"]), ["slack"])
    expect(raise).toEqual(["slack"])
  })

  it("nothing broken, nothing previously raised, nothing to do", () => {
    const { raise, clear } = reconcileAttention(new Set(), [])
    expect(raise).toEqual([])
    expect(clear).toEqual([])
  })
})
