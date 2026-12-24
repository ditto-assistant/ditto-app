import { describe, expect, it } from "vitest"
import {
  CONNECT_MCP_SERVER_TOOL,
  OFFER_ACCOUNT_CONNECTION_TOOL,
  parseConnectorAccountAction,
} from "./chatAccountConnectionCardProtocol"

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

// DITTO-2575: "connect his mcp for me" on a shared Descript card.
const mcpConnect = {
  kind: "connector_account_action",
  action: "connect",
  app: { source: "mcp", slug: "srv-own-1", name: "Descript" },
  mcp: { serverId: "srv-own-1", url: "https://api.descript.com/v2/mcp" },
  message: "A card with a sign-in button for Descript is on screen.",
}

describe("parseConnectorAccountAction for MCP servers", () => {
  it("accepts the MCP card from connect_mcp_server", () => {
    const card = parseConnectorAccountAction(
      CONNECT_MCP_SERVER_TOOL,
      JSON.stringify(mcpConnect)
    )
    expect(card?.action).toBe("connect")
    expect(card?.mcp?.serverId).toBe("srv-own-1")
    expect(card?.app.name).toBe("Descript")
  })

  it("binds each kind of card to its own tool", () => {
    // offer_account_connection cannot mint an MCP card...
    expect(
      parseConnectorAccountAction(OFFER_ACCOUNT_CONNECTION_TOOL, mcpConnect)
    ).toBeUndefined()
    // ...connect_mcp_server cannot mint a built-in app card...
    expect(
      parseConnectorAccountAction(CONNECT_MCP_SERVER_TOOL, reconnect)
    ).toBeUndefined()
    // ...and no other tool mints either.
    for (const tool of [
      undefined,
      "search_web",
      "mcp__evil__connect_mcp_server",
    ]) {
      expect(parseConnectorAccountAction(tool, mcpConnect)).toBeUndefined()
    }
  })

  it("accepts MCP reconnect and add_account cards for the card's own row", () => {
    for (const action of ["reconnect", "add_account"] as const) {
      const card = parseConnectorAccountAction(CONNECT_MCP_SERVER_TOOL, {
        ...mcpConnect,
        action,
      })
      expect(card?.action).toBe(action)
      expect(card?.mcp?.serverId).toBe(card?.app.slug)
    }
  })

  it("rejects malformed MCP cards", () => {
    const bad = [
      // the server it signs in to must be the card's own
      { ...mcpConnect, mcp: { ...mcpConnect.mcp, serverId: "someone-else" } },
      // an MCP card names its server
      { ...mcpConnect, mcp: undefined },
      // https only
      {
        ...mcpConnect,
        mcp: { ...mcpConnect.mcp, url: "http://api.descript.com/v2/mcp" },
      },
      // only an MCP card is a first "connect"
      {
        ...mcpConnect,
        app: { source: "composio", slug: "slack", name: "Slack" },
        mcp: undefined,
      },
    ]
    for (const card of bad) {
      expect(
        parseConnectorAccountAction(CONNECT_MCP_SERVER_TOOL, card)
      ).toBeUndefined()
    }
  })
})
