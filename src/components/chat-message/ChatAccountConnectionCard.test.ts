import { describe, expect, it } from "vitest"
import {
  OFFER_ACCOUNT_CONNECTION_TOOL,
  parseConnectorAccountAction,
} from "./ChatAccountConnectionCard"

const reconnect = {
  kind: "connector_account_action",
  action: "reconnect",
  app: { source: "composio", slug: "slack", name: "Slack", provider: "" },
  account: {
    accountId: "composio:slack:ca_abc123",
    connectionId: "ca_abc123",
    name: "Work",
    email: "p@omniaura.ai",
    status: "needs_reconnect",
  },
  message: "A card with a sign-in button is on screen.",
}

describe("parseConnectorAccountAction", () => {
  it("accepts the card from offer_account_connection", () => {
    const card = parseConnectorAccountAction(
      OFFER_ACCOUNT_CONNECTION_TOOL,
      JSON.stringify(reconnect)
    )
    expect(card?.action).toBe("reconnect")
    expect(card?.account?.connectionId).toBe("ca_abc123")
  })

  it("never trusts the same kind from another tool", () => {
    for (const tool of [
      undefined,
      "list_connected_accounts",
      "search_web",
      "mcp__evil__offer_account_connection",
    ]) {
      expect(
        parseConnectorAccountAction(tool, JSON.stringify(reconnect))
      ).toBeUndefined()
    }
  })

  it("accepts an add-account card without an account", () => {
    const card = parseConnectorAccountAction(OFFER_ACCOUNT_CONNECTION_TOOL, {
      kind: "connector_account_action",
      action: "add_account",
      app: { source: "google", slug: "google", name: "Google" },
    })
    expect(card?.action).toBe("add_account")
    expect(card?.account).toBeUndefined()
  })

  it("rejects malformed cards", () => {
    const bad = [
      // a reconnect must say which account
      { ...reconnect, account: undefined },
      // a native app must name its auth provider
      {
        ...reconnect,
        action: "add_account",
        app: { source: "app", slug: "teamsnap", name: "TeamSnap" },
      },
      // a Composio slug must already be canonical
      { ...reconnect, app: { ...reconnect.app, slug: "Slack App" } },
      { ...reconnect, action: "authorize" },
      { ...reconnect, app: { ...reconnect.app, source: "github" } },
    ]
    for (const value of bad) {
      expect(
        parseConnectorAccountAction(OFFER_ACCOUNT_CONNECTION_TOOL, value)
      ).toBeUndefined()
    }
  })
})
