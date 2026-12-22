/// <reference lib="dom" />
import { cleanup, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { automationToolSection } from "@/api/automations"
import type { MCPServer } from "@/api/mcpServers"
import { ToolAccessMatrix } from "@/components/automations/ToolAccessMatrix"
import { RepoMentionPopover } from "@/components/RepoMentionPopover"
import { AgentToolPicker } from "@/components/threads/AgentToolPicker"
import { flush } from "solid-js"
import ConnectorLogo, { hasConnectorBrand } from "./ConnectorLogo"
import {
  type BrandedConnector,
  brandedConnectorForKey,
  rememberBrandedConnectors,
  rememberBrandedMcpServers,
} from "@/lib/brandedConnectors"
import { resolveContextMentionDisplay } from "@/lib/contextMentionPresentation"
import {
  mcpServerMentionOption,
  mcpServerMentionOptions,
} from "@/lib/mcpServerMentionOption"
import {
  mentionAllowedByPolicy,
  mentionPolicyTarget,
} from "@/lib/mentionToolPolicy"
import { FIXTURE_CONNECTORS } from "./brandedConnectorsFixture"

vi.mock("@/lib/apiBase", async (original) => ({
  ...(await original<typeof import("@/lib/apiBase")>()),
  getAPIBaseURL: () => "https://api.example.com",
}))

const t = (key: string) => key

const serverFor = (connector?: BrandedConnector): MCPServer => ({
  id: "3f9a2c71-0000-4000-8000-000000000001",
  user_id: "u1",
  // What the person happened to call it; a branded server is never shown
  // under this name.
  name: "my renamed server",
  transport: "sse",
  config: {
    url: connector?.url ?? "https://mcp.example.com/mcp",
    auth_type: "oauth",
  },
  enabled: true,
  created_at: new Date(0),
  updated_at: new Date(0),
  oauth_status: "connected",
  connector,
})

const logoOf = (connector: BrandedConnector) =>
  connector.logo_url
    ? `https://api.example.com${connector.logo_url}`
    : undefined

afterEach(cleanup)

// Every branded connector the backend registry serves (the fixture is its
// catalog) draws as the partner's app on every surface that shows a server,
// a mention or a tool, and never as an MCP server. Adding a partner to the
// registry adds it to every case here.
describe.each(FIXTURE_CONNECTORS.map((c) => [c.id, c] as const))(
  "branded connector %s",
  (_, connector) => {
    it("is offered under Apps in the composer picker (web, desktop and the phone sheet)", () => {
      const option = mcpServerMentionOption(serverFor(connector), t)
      expect(option).toMatchObject({
        kind: "app",
        label: connector.name,
        detail: connector.description,
        iconUrl: logoOf(connector),
      })
      for (const mode of ["popover", "sheet"] as const) {
        render(() => (
          <RepoMentionPopover
            mode={mode}
            items={[option]}
            isLoading={false}
            visible
            selectedIndex={0}
            onSelect={vi.fn()}
          />
        ))
        expect(screen.getByText("Apps")).toBeInTheDocument()
        expect(screen.queryByText("MCP servers")).toBeNull()
        expect(screen.queryByText("my renamed server")).toBeNull()
        const row = screen.getByRole("option", {
          name: new RegExp(connector.name),
        })
        if (connector.logo_url)
          expect(row.querySelector("img")?.getAttribute("src")).toBe(
            logoOf(connector)
          )
        cleanup()
      }
    })

    it("still sends, and is allowed, as a mention of the person's server", () => {
      const server = serverFor(connector)
      const option = mcpServerMentionOption(server, t)
      expect(option.contextMention).toMatchObject({
        type: "mcp_server",
        id: server.id,
      })
      expect(mentionPolicyTarget(option)).toEqual({
        kind: "mcp_server",
        id: server.id,
      })
      const restricted = (ids: string[]) => ({
        kind: "restricted" as const,
        connections: new Set(ids),
      })
      expect(
        mentionAllowedByPolicy(
          mentionPolicyTarget(option),
          restricted([server.id])
        )
      ).toBe(true)
      expect(
        mentionAllowedByPolicy(mentionPolicyTarget(option), restricted([]))
      ).toBe(false)
    })

    it("reads as its app in a sent message", () => {
      const server = serverFor(connector)
      rememberBrandedMcpServers([server])
      const token = mcpServerMentionOption(server, t).token
      const display = resolveContextMentionDisplay(
        "mcp_server",
        token.slice("@mcp:".length)
      )
      expect(display.label).toBe(connector.name)
      expect(display.accessibleLabel).toBe(`App: ${connector.name}`)
      if (connector.logo_url)
        expect(display.iconMarkup).toContain(
          `src="${logoOf(connector)!.replace(/&/g, "&amp;")}"`
        )
    })

    it("groups its tools under its app in the agent tool picker", () => {
      render(() => (
        <AgentToolPicker
          catalog={{
            workspaceKind: "personal",
            personalConnectionPolicy: "allow_all",
            companyId: "",
            companyRole: "",
            connections: [],
            tools: [
              {
                name: "my_renamed_server__search",
                label: "Search",
                description: "",
                group: "mcp",
                connectionId: "server-1",
                connectionName: "my renamed server",
                connector,
                personalConnection: true,
                available: true,
                blockedReason: "",
              },
            ],
          }}
          loading={false}
          error={false}
          mode="custom"
          selected={[]}
          onModeChange={() => undefined}
          onSelectedChange={vi.fn()}
        />
      ))
      const group = screen.getByRole("button", {
        name: new RegExp(connector.name),
      })
      expect(screen.queryByText("my renamed server")).toBeNull()
      if (connector.logo_url)
        expect(group.querySelector("img")?.getAttribute("src")).toBe(
          logoOf(connector)
        )
    })

    it("lists its tools as its own app for workflows and Code Mode", () => {
      const tool = {
        name: "my_renamed_server__search",
        label: "Search",
        group: "mcp",
        toolkit: connector.name,
        connector: connector.id,
      }
      expect(automationToolSection(tool)).toEqual({
        key: `connector:${connector.id}`,
        appName: connector.name,
        rankAs: "app",
      })
      render(() => (
        <ToolAccessMatrix
          catalog={[tool]}
          allowed=""
          autoApprove=""
          onAllowedChange={vi.fn()}
          onAutoApproveChange={vi.fn()}
        />
      ))
      expect(screen.getByText(connector.name)).toBeInTheDocument()
      expect(screen.queryByText("Connected MCP servers")).toBeNull()
    })
  }
)

describe("a custom MCP server", () => {
  it("is still offered, mentioned and listed as an MCP server", () => {
    const server = serverFor(undefined)
    const option = mcpServerMentionOption(server, t)
    expect(option).toMatchObject({
      kind: "mcp_server",
      label: "my renamed server",
    })
    rememberBrandedMcpServers([server])
    expect(
      resolveContextMentionDisplay(
        "mcp_server",
        option.token.slice("@mcp:".length)
      ).accessibleLabel
    ).toMatch(/^MCP server: /)
    render(() => (
      <RepoMentionPopover
        items={[option]}
        isLoading={false}
        visible
        selectedIndex={0}
        onSelect={vi.fn()}
      />
    ))
    expect(within(document.body).getByText("MCP servers")).toBeInTheDocument()
    expect(
      automationToolSection({ name: "x__y", label: "Y", group: "mcp" })
    ).toEqual({ key: "mcp", rankAs: "mcp" })
  })
})

const withLogo = FIXTURE_CONNECTORS.find((c) => c.logo_url)!

describe("the branded connector index", () => {
  it("draws a key's logo once the catalog names it", () => {
    rememberBrandedConnectors(FIXTURE_CONNECTORS)
    for (const key of [withLogo.id, `mcp-${withLogo.id}`]) {
      expect(hasConnectorBrand(key)).toBe(true)
      const { container } = render(() =>
        ConnectorLogo({ logoKey: key, size: 20 })
      )
      expect(container.querySelector("img")?.getAttribute("src")).toBe(
        logoOf(withLogo)
      )
      cleanup()
    }
  })

  it("keeps a mention branded after its server is renamed", () => {
    const server = {
      ...serverFor(withLogo),
      id: "5a7e1d00-0000-4000-8000-000000000003",
    }
    const before = mcpServerMentionOption(server, t).token
    rememberBrandedMcpServers([{ ...server, name: "a brand new name" }])
    expect(
      resolveContextMentionDisplay("mcp_server", before.slice("@mcp:".length))
        .label
    ).toBe(withLogo.name)
  })

  it("redraws a sent mention whose server list loads after it", () => {
    const server = {
      ...serverFor(withLogo),
      id: "9e1d0c55-0000-4000-8000-000000000002",
    }
    const token = mcpServerMentionOption(server, t).token
    const slug = token.slice("@mcp:".length)
    render(() => (
      <span>
        {resolveContextMentionDisplay("mcp_server", slug).accessibleLabel}
      </span>
    ))
    expect(screen.queryByText(`App: ${withLogo.name}`)).toBeNull()
    rememberBrandedMcpServers([server])
    flush()
    expect(screen.getByText(`App: ${withLogo.name}`)).toBeInTheDocument()
  })

  it("names a connector's tool section from the catalog without a toolkit", () => {
    rememberBrandedConnectors(FIXTURE_CONNECTORS)
    expect(
      automationToolSection({
        name: "x__y",
        label: "Y",
        group: "mcp",
        connector: withLogo.id,
      }).appName
    ).toBe(withLogo.name)
  })
})

describe("two servers on one branded connector", () => {
  it("get mention labels that tell them apart", () => {
    const connector = FIXTURE_CONNECTORS[0]!
    const server = (id: string, name: string) => ({
      ...serverFor(connector),
      id,
      name,
    })
    const named = mcpServerMentionOptions(
      [server("aaaaaa-1", "Work"), server("bbbbbb-2", "Personal")],
      t
    ).map((option) => option.label)
    expect(named).toEqual([
      `${connector.name} (Work)`,
      `${connector.name} (Personal)`,
    ])
    const sameName = mcpServerMentionOptions(
      [server("aaaaaa-1", connector.name), server("bbbbbb-2", connector.name)],
      t
    ).map((option) => option.label)
    expect(new Set(sameName).size).toBe(2)
    expect(
      mcpServerMentionOptions([server("aaaaaa-1", "Work")], t)[0]!.label
    ).toBe(connector.name)
  })
})

describe("the branded connector index, kept honest", () => {
  it("stops drawing a connector the catalog drops", () => {
    rememberBrandedMcpServers([])
    rememberBrandedConnectors(FIXTURE_CONNECTORS)
    expect(brandedConnectorForKey(withLogo.id)?.id).toBe(withLogo.id)
    rememberBrandedConnectors(
      FIXTURE_CONNECTORS.filter((c) => c.id !== withLogo.id)
    )
    expect(brandedConnectorForKey(withLogo.id)).toBeUndefined()
    rememberBrandedConnectors(FIXTURE_CONNECTORS)
  })

  it("resolves an id in any case", () => {
    rememberBrandedConnectors(FIXTURE_CONNECTORS)
    expect(brandedConnectorForKey(withLogo.id.toUpperCase())?.id).toBe(
      withLogo.id
    )
  })

  it("does not guess between two servers that share a mention id part", () => {
    const other = FIXTURE_CONNECTORS.find((c) => c.id !== withLogo.id)!
    const a = { ...serverFor(withLogo), id: "c0ffee00-a", name: "Alpha" }
    const b = { ...serverFor(other), id: "c0ffee00-b", name: "Beta" }
    rememberBrandedMcpServers([a, b])
    const token = (server: MCPServer) =>
      mcpServerMentionOption(server, t).token.slice("@mcp:".length)
    // Exact tokens still resolve to their own connector.
    expect(resolveContextMentionDisplay("mcp_server", token(a)).label).toBe(
      withLogo.name
    )
    expect(resolveContextMentionDisplay("mcp_server", token(b)).label).toBe(
      other.name
    )
    // A renamed mention of either is ambiguous by id part: no brand.
    expect(
      resolveContextMentionDisplay("mcp_server", "old-name-c0ffee00")
        .accessibleLabel
    ).toMatch(/^MCP server: /)
  })
})

describe("the mention index follows the current servers", () => {
  it("forgets a renamed server's old mention once it is no longer branded", () => {
    const server = {
      ...serverFor(withLogo),
      id: "0dd5e700-0000-4000-8000-000000000004",
    }
    const old = mcpServerMentionOption(server, t).token.slice("@mcp:".length)
    rememberBrandedMcpServers([{ ...server, name: "renamed" }])
    expect(resolveContextMentionDisplay("mcp_server", old).label).toBe(
      withLogo.name
    )
    rememberBrandedMcpServers([
      { ...server, name: "renamed", connector: undefined },
    ])
    expect(
      resolveContextMentionDisplay("mcp_server", old).accessibleLabel
    ).toMatch(/^MCP server: /)
  })

  it("treats an id part shared with an unbranded server as ambiguous", () => {
    const branded = {
      ...serverFor(withLogo),
      id: "abcdef12-a",
      name: "Lead",
    }
    const custom = {
      ...serverFor(undefined),
      id: "abcdef12-b",
      name: "Other",
    }
    for (const order of [
      [custom, branded],
      [branded, custom],
    ]) {
      rememberBrandedMcpServers(order)
      expect(
        resolveContextMentionDisplay("mcp_server", "old-name-abcdef12")
          .accessibleLabel
      ).toMatch(/^MCP server: /)
    }
  })
})

describe("custom servers with one name", () => {
  it("get mention labels that tell them apart", () => {
    const custom = (id: string) => ({
      ...serverFor(undefined),
      id,
      name: "Notes",
    })
    const labels = mcpServerMentionOptions(
      [custom("aaaaaa-1"), custom("bbbbbb-2")],
      t
    ).map((option) => option.label)
    expect(new Set(labels).size).toBe(2)
    expect(labels[0]).toMatch(/^Notes \(/)
    // Ids that share their first six characters fall back to the whole id.
    const twins = mcpServerMentionOptions(
      [custom("abcdef-1"), custom("abcdef-2")],
      t
    ).map((option) => option.label)
    expect(new Set(twins).size).toBe(2)
  })
})
