import { describe, expect, it } from "vitest"
import type { ComposioApp } from "@/api/composio"
import type { MCPServer } from "@/api/mcpServers"
import type { NativeApp } from "@/api/nativeApps"
import {
  connectedAppResults,
  type ConnectedAppSources,
  searchConnectedApps,
} from "@/lib/connectedAppSearch"

const t = (value: unknown) => String(value)

const composio = (
  slug: string,
  name: string,
  connectionStatus: ComposioApp["connectionStatus"] = "connected"
) =>
  ({
    slug,
    name,
    description: `${name} tools`,
    connectionStatus,
  }) as ComposioApp

const native = (id: string, over: Partial<NativeApp> = {}) =>
  ({
    id,
    name: id,
    description: `${id} by Ditto`,
    enabled: true,
    connectionStatus: "connected",
    providers: [{ id: "p", authModel: "oauth", canConnect: true }],
    ...over,
  }) as NativeApp

const server = (id: string, over: Partial<MCPServer> = {}) =>
  ({
    id,
    name: id,
    enabled: true,
    config: { auth_type: "oauth" },
    oauth_status: "connected",
    ...over,
  }) as MCPServer

const results = (sources: Partial<ConnectedAppSources>) =>
  connectedAppResults(
    { composio: [], native: [], github: undefined, servers: [], ...sources },
    t as never
  )

describe("connectedAppResults", () => {
  it("points each kind of connection at its own manager", () => {
    expect(
      results({
        composio: [composio("google_drive", "Google Drive")],
        native: [native("slack")],
        github: {
          connected: true,
          reauthorizationRequired: false,
          dittoAccounts: [],
        },
        servers: [
          server("s1", {
            connector: {
              id: "linear",
              name: "Linear",
              description: "Issues",
            } as MCPServer["connector"],
          }),
          server("s 2", { name: "Notion" }),
        ],
      }).map(({ name, target }) => [name, target])
    ).toEqual([
      ["slack", { path: "/settings/apps?connect=slack&connectSource=ditto" }],
      ["GitHub", { path: "/settings/apps?connect=github&connectSource=ditto" }],
      [
        "Google Drive",
        {
          path: "/settings/apps?connect=google_drive&connectSource=composio",
        },
      ],
      ["Linear", { connectorId: "linear" }],
      ["Notion", { path: "/connections/mcp?reconnect=s%202" }],
    ])
  })

  it("leaves out apps with nothing to manage", () => {
    expect(
      results({
        composio: [composio("notion", "Notion", "available")],
        native: [
          native("weather", {
            providers: [
              { id: "p", authModel: "managed_credentials", canConnect: false },
            ],
          }),
          native("paused", { enabled: false }),
          native("new", { connectionStatus: "available" }),
        ],
        servers: [
          server("s1", {
            oauth_status: "not_connected",
            connector: { id: "linear", name: "Linear" } as never,
          }),
          server("s2", { oauth_status: "not_connected" }),
          server("s3", { oauth_status: undefined }),
        ],
      })
    ).toEqual([])
  })

  it("flags a custom server that is off or needs a new sign-in", () => {
    const rows = results({
      servers: [
        server("off", { enabled: false }),
        server("expired", { oauth_status: "expired" }),
        server("headers", {
          config: { auth_type: "headers" } as MCPServer["config"],
          oauth_status: undefined,
        }),
      ],
    })
    expect(
      rows.map(({ name, needsAttention }) => [name, needsAttention])
    ).toEqual([
      ["off", true],
      ["expired", true],
      ["headers", false],
    ])
  })

  it("lists an app once and says when it needs attention", () => {
    const rows = results({
      composio: [
        composio("notion", "Notion", "needs_attention"),
        composio("notion", "Notion"),
      ],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].needsAttention).toBe(true)
  })
})

describe("searchConnectedApps", () => {
  it("matches names, those that start with the term first", () => {
    const apps = results({
      composio: [
        composio("google_drive", "Google Drive"),
        composio("drivetime", "DriveTime"),
        composio("notion", "Notion"),
      ],
    })
    const names = (term: string) =>
      searchConnectedApps(apps, term).map((app) => app.name)
    expect(names(" drive ")).toEqual(["DriveTime", "Google Drive"])
    expect(names("")).toEqual([])
    expect(names("linear")).toEqual([])
  })
})
