import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  AccessibleKnowledgeGraphSchema,
  AccessibleKnowledgeGraphsResponseSchema,
} from "@/api/accessibleKnowledgeGraphs"
import {
  AppResponseSchema,
  AppsListResponseSchema,
  CompanyGraphsListSchema,
  CompanySearchResultsSchema,
  DeleteAppResponseSchema,
  GraphKeyResponseSchema,
  GraphKeysListSchema,
  GraphKeyThreadsListSchema,
  GraphShareSchema,
  GraphSharesListSchema,
  GraphsListResponseSchema,
  GraphTransferResponseSchema,
  IncomingGraphTransfersSchema,
  OkResponseSchema,
  PromoteGraphResponseSchema,
  PublishRequestSchema,
  RenameGraphSlugResponseSchema,
  RevokeGraphKeyResponseSchema,
  UpdateGraphKeyToolsSchema,
} from "@/api/appStore"
import {
  AddMemberResultSchema,
  CompaniesListSchema,
  CompanyDomainSchema,
  CompanyDomainsListSchema,
  CompanyInvitationsListSchema,
  CompanyInviteLinkSchema,
  CompanyInviteLinksListSchema,
  CompanyInvitesListSchema,
  CompanyJoinOptionsListSchema,
  CompanyLifecycleSummarySchema,
  CompanyMCPConnectionRequestsListSchema,
  CompanyMembersListSchema,
  CompanyMergeResultSchema,
  CompanySchema,
  CompanySubscriberMetricsSchema,
  UpgradeHandleResultSchema,
} from "@/api/companies"
import { CreditPacksResponseSchema } from "@/api/creditPacks"
import {
  atLimit,
  EntitlementsResponseSchema,
  RESOURCE_COMPANY,
  RESOURCE_DEDICATED_GRAPH,
  UNLIMITED,
} from "@/api/entitlements"
import {
  InferenceAPIKeySchema,
  InferenceAPIKeysResponseSchema,
  InferenceEndpointSchema,
  InferenceEndpointsResponseSchema,
  InferenceTraceDownloadSchema,
} from "@/api/inferenceEndpoints"
import {
  MCPAPIKeyListResponseSchema,
  MCPAPIKeySchema,
  MCPKeyRevokeResponseSchema,
} from "@/api/mcpKeys"
import { OpenRouterModelsResponseSchema } from "@/api/openRouterModels"
import {
  CompanyCreditsSchema,
  CompanyTransferResultSchema,
  KeySharesResponseSchema,
} from "@/api/orgInference"
import { fetchWithDittoHeaders } from "../mockFetch"
import { fetchDittoAPI } from "../mockFetchDittoAPI"
import {
  findApp,
  resetWorkspaceSimulatorState,
  workspace,
} from "./workspaceState"

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE"

const networkGuard = vi.fn().mockRejectedValue(new Error("Network escaped"))

beforeEach(() => {
  resetWorkspaceSimulatorState()
  networkGuard.mockClear()
  vi.stubGlobal("fetch", networkGuard)
})

afterEach(() => {
  expect(networkGuard).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

async function ok<T extends z.ZodType>(
  url: string,
  schema: T,
  options: { method?: Method; body?: unknown } = {}
): Promise<z.infer<T>> {
  const result = await fetchDittoAPI(url, schema, options)
  if (result.err) throw result.err
  return result.ok as z.infer<T>
}

async function status(url: string, method: Method, body?: unknown) {
  const result = await fetchDittoAPI(url, z.unknown(), { method, body })
  return result.err ? ((result.err as { status?: number }).status ?? 500) : "ok"
}

describe("simulator companies", () => {
  it("creates, renames, re-handles and deletes a company", async () => {
    const created = await ok("/api/v5/companies", CompanySchema, {
      method: "POST",
      body: { name: "Northwind Studio" },
    })
    expect(created).toMatchObject({ slug: "northwind-studio", role: "owner" })
    let list = await ok("/api/v5/companies", CompaniesListSchema)
    expect(list.companies.map((c) => c.name)).toEqual([
      "Omni Aura",
      "Northwind Studio",
    ])

    await ok(`/api/v5/companies/${created.id}`, CompanySchema, {
      method: "PATCH",
      body: { name: "Northwind" },
    })
    const slug = await ok(
      `/api/v5/companies/${created.id}/slug`,
      CompanySchema,
      {
        method: "PATCH",
        body: { slug: "Northwind" },
      }
    )
    expect(slug.slug).toBe("northwind")
    expect(
      await status(`/api/v5/companies/${created.id}/slug`, "PATCH", {
        slug: "omniaura",
      })
    ).toBe(409)

    list = await ok("/api/v5/companies", CompaniesListSchema)
    expect(list.companies[1]).toMatchObject({
      name: "Northwind",
      slug: "northwind",
    })

    // Provisioning mints the main graph, which then shows under the company
    // and in the Memories picker.
    expect(
      (
        await ok(
          `/api/v5/companies/${created.id}/graphs`,
          CompanyGraphsListSchema
        )
      ).graphs
    ).toEqual([])
    await ok(`/api/v5/companies/${created.id}/provision-graph`, z.unknown(), {
      method: "POST",
      body: {},
    })
    const graphs = await ok(
      `/api/v5/companies/${created.id}/graphs`,
      CompanyGraphsListSchema
    )
    expect(graphs.graphs).toHaveLength(1)
    expect(graphs.graphs[0].isMain).toBe(true)
    const kgs = await ok(
      "/api/v5/knowledge-graphs",
      AccessibleKnowledgeGraphsResponseSchema
    )
    expect(kgs.knowledgeGraphs.some((g) => g.alias === "northwind")).toBe(true)

    await ok(`/api/v5/companies/${created.id}`, z.unknown(), {
      method: "DELETE",
    })
    list = await ok("/api/v5/companies", CompaniesListSchema)
    expect(list.companies.map((c) => c.id)).toEqual(["sim-company"])
  })

  it("joins a company through the verified-domain offer", async () => {
    const options = () =>
      ok("/api/v5/company-join-options", CompanyJoinOptionsListSchema)
    expect((await options()).companies.map((c) => c.id)).toEqual([
      "sim-join-company",
    ])
    const joined = await ok(
      "/api/v5/companies/sim-join-company/join",
      z.object({ companyID: z.string(), role: z.string(), status: z.string() }),
      { method: "POST" }
    )
    expect(joined).toEqual({
      companyID: "sim-join-company",
      role: "member",
      status: "joined",
    })
    const list = await ok("/api/v5/companies", CompaniesListSchema)
    expect(
      list.companies.find((c) => c.id === "sim-join-company")
    ).toMatchObject({ name: "Example Team", role: "member" })
    expect((await options()).companies).toEqual([])
    expect(
      await status("/api/v5/companies/sim-join-company/join", "POST")
    ).toBe(409)
    expect(
      await status("/api/v5/companies/sim-harbor-company/join", "POST")
    ).toBe(403)
  })

  it("keeps the company quota in step with the companies Maya owns", async () => {
    const companyQuota = async () =>
      (
        await ok("/api/v5/entitlements", EntitlementsResponseSchema)
      ).entitlements.find((e) => e.resource === RESOURCE_COMPANY)
    const before = await companyQuota()
    // Omni Aura is one of three, so "Create company" is offered.
    expect(before).toMatchObject({ used: 1, limit: 3 })
    expect(atLimit(before)).toBe(false)
    await ok("/api/v5/companies", CompanySchema, {
      method: "POST",
      body: { name: "Northwind Studio" },
    })
    expect((await companyQuota())?.used).toBe(2)
  })

  it("reports Spaces as unlimited, like every plan since DITTO-2668", async () => {
    const spaces = (
      await ok("/api/v5/entitlements", EntitlementsResponseSchema)
    ).entitlements.find((e) => e.resource === RESOURCE_DEDICATED_GRAPH)
    expect(spaces?.limit).toBe(UNLIMITED)
    expect(atLimit(spaces)).toBe(false)
  })

  it("manages members, invites, domains, links and MCP requests", async () => {
    const base = "/api/v5/companies/sim-company"
    const invited = await ok(`${base}/members`, AddMemberResultSchema, {
      method: "POST",
      body: { email: "sam@northstar.example", role: "member" },
    })
    expect(invited.acceptURL).toContain("/companies/join/")
    let invites = await ok(`${base}/invites`, CompanyInvitesListSchema)
    const invite = invites.invites.find(
      (i) => i.email === "sam@northstar.example"
    )
    expect(invite).toBeDefined()
    await ok(`${base}/invites/${invite!.id}`, z.unknown(), { method: "DELETE" })
    invites = await ok(`${base}/invites`, CompanyInvitesListSchema)
    expect(invites.invites.map((i) => i.email)).toEqual(["pending@example.com"])

    await ok(`${base}/members/sim-member-2`, z.unknown(), {
      method: "PATCH",
      body: { role: "admin" },
    })
    let members = await ok(`${base}/members`, CompanyMembersListSchema)
    expect(members.members.find((m) => m.id === "sim-member-2")?.role).toBe(
      "admin"
    )
    expect(await status(`${base}/members/sim-member-owner`, "DELETE")).toBe(409)
    await ok(`${base}/members/sim-member-2`, z.unknown(), { method: "DELETE" })
    members = await ok(`${base}/members`, CompanyMembersListSchema)
    expect(members.members.map((m) => m.name)).toEqual(["Maya Rivera"])

    const domain = await ok(`${base}/domains`, CompanyDomainSchema, {
      method: "POST",
      body: { domain: "Northstar.Example" },
    })
    expect(domain.domain).toBe("northstar.example")
    await ok(`${base}/domains/sim-domain-1`, z.unknown(), { method: "DELETE" })
    const domains = await ok(`${base}/domains`, CompanyDomainsListSchema)
    expect(domains.domains.map((d) => d.domain)).toEqual(["northstar.example"])

    const link = await ok(`${base}/invite-links`, CompanyInviteLinkSchema, {
      method: "POST",
      body: {
        audience: "domains",
        allowedDomains: ["northstar.example"],
        role: "member",
      },
    })
    await ok(`${base}/invite-links/${link.id}`, z.unknown(), {
      method: "DELETE",
    })
    const links = await ok(`${base}/invite-links`, CompanyInviteLinksListSchema)
    expect(links.links.find((l) => l.id === link.id)).toMatchObject({
      active: false,
    })
    expect(links.links.find((l) => l.id === "sim-link-1")?.active).toBe(true)

    const reviewed = await ok(
      `${base}/mcp-connection-requests/sim-mcp-request-1`,
      z.object({ id: z.string(), status: z.enum(["approved", "denied"]) }),
      { method: "PATCH", body: { status: "approved" } }
    )
    expect(reviewed.status).toBe("approved")
    const requests = await ok(
      `${base}/mcp-connection-requests`,
      CompanyMCPConnectionRequestsListSchema
    )
    expect(requests.requests[0].status).toBe("approved")

    const lifecycle = await ok(
      `${base}/lifecycle`,
      CompanyLifecycleSummarySchema
    )
    expect(lifecycle).toMatchObject({ members: 1, domains: 1, graphs: 3 })
    const metrics = await ok(
      `${base}/metrics/subscribers`,
      CompanySubscriberMetricsSchema
    )
    expect(metrics.currentSubscribers).toBe(7)
    expect(metrics.activity?.[0]).toMatchObject({
      reached: 5,
      agents: 2,
      fetches: 4,
    })
    expect(metrics.series.map((row) => row.agents)).toEqual([1, 2])
    const personal = await ok(
      "/api/v5/me/metrics/subscribers",
      CompanySubscriberMetricsSchema
    )
    expect(personal.currentSubscribers).toBe(0)
  })

  it("accepts and declines incoming invitations", async () => {
    await ok(
      "/api/v5/companies/sim-invited-company/membership/accept",
      z.unknown(),
      { method: "POST" }
    )
    const invitations = await ok(
      "/api/v5/company-invitations",
      CompanyInvitationsListSchema
    )
    expect(invitations.invitations).toEqual([])
    const list = await ok("/api/v5/companies", CompaniesListSchema)
    expect(
      list.companies.find((c) => c.id === "sim-invited-company")
    ).toMatchObject({ name: "Northstar Labs", role: "member" })
    expect(
      await status(
        "/api/v5/companies/sim-invited-company/membership/decline",
        "POST"
      )
    ).toBe(404)
  })

  it("transfers credits, merges, upgrades a handle and searches", async () => {
    const transfer = await ok(
      "/api/v5/companies/sim-company/credits/transfer",
      CompanyTransferResultSchema,
      { method: "POST", body: { tokens: 2_000_000_000 } }
    )
    expect(transfer.transferredTokens).toBe(2_000_000_000)
    const credits = await ok(
      "/api/v5/companies/sim-company/credits",
      CompanyCreditsSchema
    )
    expect(credits.balanceTokens).toBe(2_000_000_000)
    expect(credits.purchases).toHaveLength(1)

    const upgraded = await ok(
      "/api/v5/companies/upgrade-from-handle",
      UpgradeHandleResultSchema,
      {
        method: "POST",
        body: { companyHandle: "Rivera Research", kgOption: "empty" },
      }
    )
    expect(upgraded.company.slug).toBe("rivera-research")
    expect(upgraded.mainKgID).not.toBe("")

    const merged = await ok(
      `/api/v5/companies/${upgraded.company.id}/merge`,
      CompanyMergeResultSchema,
      { method: "POST", body: { targetCompanyId: "sim-company" } }
    )
    expect(merged.target.id).toBe("sim-company")
    expect(merged.moved.graphs).toBe(1)
    const list = await ok("/api/v5/companies", CompaniesListSchema)
    expect(list.companies.map((c) => c.id)).toEqual(["sim-company"])

    const found = await ok(
      "/api/v5/companies/search?q=north",
      CompanySearchResultsSchema
    )
    expect(found.map((c) => c.username)).toContain("northstar")
  })
})

describe("simulator apps and dedicated graphs", () => {
  it("creates, updates, re-slugs, transfers, publishes and deletes an app", async () => {
    const app = await ok("/api/v5/admin/apps", AppResponseSchema, {
      method: "POST",
      body: { name: "Field Notes", companyId: "sim-company" },
    })
    let apps = await ok(
      "/api/v5/admin/apps?company=sim-company",
      AppsListResponseSchema
    )
    expect(apps.apps.map((a) => a.name)).toEqual(["Field Notes"])

    await ok(`/api/v5/admin/apps/${app.appID}`, AppResponseSchema, {
      method: "PATCH",
      body: { name: "Field Notes Pro", enabled: true, description: "Notes." },
    })
    const slug = await ok(
      `/api/v5/admin/apps/${app.appID}/slug`,
      RenameGraphSlugResponseSchema,
      { method: "PATCH", body: { slug: "Field Notes Pro" } }
    )
    expect(slug.slug).toBe("field-notes-pro")
    apps = await ok(
      "/api/v5/admin/apps?company=sim-company",
      AppsListResponseSchema
    )
    expect(apps.apps[0]).toMatchObject({
      name: "Field Notes Pro",
      enabled: true,
      slug: "field-notes-pro",
    })

    const transfer = await ok(
      `/api/v5/admin/apps/${app.appID}/transfer`,
      GraphTransferResponseSchema,
      { method: "POST", body: { target: "@priya" } }
    )
    expect(transfer).toMatchObject({ ok: true, targetUsername: "priya" })
    const cancelled = await ok(
      `/api/v5/admin/apps/${app.appID}/transfer/cancel`,
      OkResponseSchema,
      { method: "POST", body: {} }
    )
    expect(cancelled.ok).toBe(true)

    expect(
      await status(`/api/v5/admin/apps/${app.appID}/publish-request`, "GET")
    ).toBe(404)
    await ok(
      `/api/v5/admin/apps/${app.appID}/publish-request`,
      PublishRequestSchema,
      {
        method: "POST",
        body: { name: "Field Notes Pro", tagline: "Notes that remember" },
      }
    )
    const request = await ok(
      `/api/v5/admin/apps/${app.appID}/publish-request`,
      PublishRequestSchema
    )
    expect(request.status).toBe("pending")

    const deleted = await ok(
      `/api/v5/admin/apps/${app.appID}`,
      DeleteAppResponseSchema,
      {
        method: "DELETE",
      }
    )
    expect(deleted.ok).toBe(true)
    apps = await ok(
      "/api/v5/admin/apps?company=sim-company",
      AppsListResponseSchema
    )
    expect(apps.apps).toEqual([])
  })

  it("creates a Space, mints and scopes a key, shares it and promotes it", async () => {
    const graph = await ok("/api/v5/graphs", AppResponseSchema, {
      method: "POST",
      body: { name: "Customer interviews" },
    })
    const graphs = await ok("/api/v5/graphs", GraphsListResponseSchema)
    expect(graphs.graphs.map((g) => g.name)).toContain("Customer interviews")
    const kgs = await ok(
      "/api/v5/knowledge-graphs",
      AccessibleKnowledgeGraphsResponseSchema
    )
    expect(kgs.knowledgeGraphs[2]).toMatchObject({
      alias: "customer-interviews",
      owned: true,
    })

    const key = await ok(
      `/api/v5/admin/apps/${graph.appID}/graph-key`,
      GraphKeyResponseSchema,
      { method: "POST", body: { name: "Interview bot" } }
    )
    expect(key.apiKey).not.toBe("")
    await ok(
      `/api/v5/admin/keys/${key.keyID}/tools`,
      UpdateGraphKeyToolsSchema,
      {
        method: "PATCH",
        body: { tools: ["search_memories"] },
      }
    )
    const threads = await ok(
      `/api/v5/admin/apps/${graph.appID}/graph-keys/${key.keyID}/threads`,
      GraphKeyThreadsListSchema,
      { method: "PUT", body: { read: ["notes"], write: ["notes", "digest"] } }
    )
    expect(threads.threads).toEqual([
      {
        threadId: "thread-notes",
        label: "notes",
        canRead: true,
        canWrite: true,
      },
      {
        threadId: "thread-digest",
        label: "digest",
        canRead: false,
        canWrite: true,
      },
    ])
    const keys = await ok(
      `/api/v5/admin/apps/${graph.appID}/graph-keys`,
      GraphKeysListSchema
    )
    expect(keys.keys).toMatchObject([
      { name: "Interview bot", tools: ["search_memories"] },
    ])
    const revoked = await ok(
      `/api/v5/admin/apps/${graph.appID}/graph-keys/${key.keyID}`,
      RevokeGraphKeyResponseSchema,
      { method: "DELETE" }
    )
    expect(revoked.ok).toBe(true)
    expect(
      (
        await ok(
          `/api/v5/admin/apps/${graph.appID}/graph-keys`,
          GraphKeysListSchema
        )
      ).keys
    ).toEqual([])

    const share = await ok(
      `/api/v5/graphs/${graph.appID}/shares`,
      GraphShareSchema,
      {
        method: "POST",
        body: { userUsername: "priya", role: "editor" },
      }
    )
    expect(share.subjectName).toBe("Priya Shah")
    await ok(`/api/v5/graphs/${graph.appID}/shares/${share.id}`, z.unknown(), {
      method: "DELETE",
    })
    expect(
      (await ok(`/api/v5/graphs/${graph.appID}/shares`, GraphSharesListSchema))
        .shares
    ).toEqual([])

    const promoted = await ok(
      `/api/v5/graphs/${graph.appID}/promote`,
      PromoteGraphResponseSchema,
      { method: "POST", body: { companyId: "sim-company" } }
    )
    expect(promoted.kind).toBe("app")
    const apps = await ok(
      "/api/v5/admin/apps?company=sim-company",
      AppsListResponseSchema
    )
    expect(apps.apps.map((a) => a.appID)).toEqual([graph.appID])
  })

  it("accepts an incoming transfer and resolves and deletes Spaces", async () => {
    const incoming = await ok(
      "/api/v5/graph-transfers/incoming",
      IncomingGraphTransfersSchema
    )
    expect(incoming.transfers[0].graphName).toBe("Launch retro")
    await ok("/api/v5/graph-transfers/501/accept", OkResponseSchema, {
      method: "POST",
      body: {},
    })
    expect(
      (
        await ok(
          "/api/v5/graph-transfers/incoming",
          IncomingGraphTransfersSchema
        )
      ).transfers
    ).toEqual([])
    const graphs = await ok("/api/v5/graphs", GraphsListResponseSchema)
    expect(graphs.graphs.map((g) => g.name)).toContain("Launch retro")

    const resolved = await ok(
      "/api/v5/knowledge-graphs/resolve?alias=omniaura%2Fditto",
      AccessibleKnowledgeGraphSchema
    )
    expect(resolved.kgID).toBe("app_ditto_simulator")

    const response = await fetchWithDittoHeaders(
      "/api/v5/knowledge-graphs/weather-app",
      {
        method: "DELETE",
      }
    )
    expect(response.ok).toBe(true)
    const kgs = await ok(
      "/api/v5/knowledge-graphs",
      AccessibleKnowledgeGraphsResponseSchema
    )
    expect(kgs.knowledgeGraphs.some((g) => g.appID === "weather-app")).toBe(
      false
    )
  })

  it("enforces company manager authorization when inheriting company ownership from a parent Space", async () => {
    // Manager can create a subspace under a company Space they manage.
    const allowed = await ok("/api/v5/graphs", AppResponseSchema, {
      method: "POST",
      body: {
        name: "Legal",
        description: "Manage corporate legal matters",
        parent: "omniaura/ditto",
      },
    })
    expect(allowed.alias).toBe("omniaura/ditto/legal")
    expect(allowed.description).toBe("Manage corporate legal matters")

    // Non-manager member cannot inherit company ownership via parentGroupId.
    const company = workspace.companies.find((c) => c.id === "sim-company")
    if (!company) throw new Error("expected seeded sim-company")
    company.role = "member"

    const deniedById = await fetchWithDittoHeaders("/api/v5/graphs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Unauthorized Subspace",
        parentGroupId: "ditto",
      }),
    })
    expect(deniedById.status).toBe(403)
  })
})

describe("simulator Router, keys and catalogs", () => {
  it("updates, keys and deletes a Router endpoint", async () => {
    const created = await ok(
      "/api/v5/inference/endpoints",
      InferenceEndpointSchema,
      {
        method: "POST",
        body: {
          name: "Research agent",
          memoryDepth: 5,
          recallEnabled: true,
          recordEnabled: true,
        },
      }
    )
    await ok(
      `/api/v5/inference/endpoints/${created.id}`,
      InferenceEndpointSchema,
      {
        method: "PATCH",
        body: { name: "Research agent v2", routingMode: "fast" },
      }
    )
    const scoped = await ok(
      "/api/v5/inference/endpoints?kg=user_memories_simulator",
      InferenceEndpointsResponseSchema
    )
    expect(scoped.endpoints).toEqual([])
    let list = await ok(
      "/api/v5/inference/endpoints",
      InferenceEndpointsResponseSchema
    )
    expect(list.endpoints.find((e) => e.id === created.id)).toMatchObject({
      name: "Research agent v2",
      routingMode: "fast",
    })

    const key = await ok(
      `/api/v5/inference/endpoints/${created.id}/keys`,
      InferenceAPIKeySchema,
      { method: "POST", body: { name: "CI", expiresIn: "1w" } }
    )
    expect(key.key).toMatch(/^ditto_inf_/)
    await ok(
      `/api/v5/inference/endpoints/${created.id}/keys/${key.id}`,
      z.unknown(),
      {
        method: "DELETE",
      }
    )
    const keys = await ok(
      `/api/v5/inference/endpoints/${created.id}/keys`,
      InferenceAPIKeysResponseSchema
    )
    expect(keys.keys[0].revokedAt).not.toBeNull()

    await ok(`/api/v5/inference/endpoints/${created.id}`, z.unknown(), {
      method: "DELETE",
    })
    list = await ok(
      "/api/v5/inference/endpoints",
      InferenceEndpointsResponseSchema
    )
    expect(list.endpoints.map((e) => e.id)).toEqual(["sim-endpoint-coding"])

    const download = await ok(
      "/api/v5/inference/traces/sim-trace-1/download",
      InferenceTraceDownloadSchema
    )
    expect(download.url.startsWith("data:")).toBe(true)
  })

  it("shares a provider key and revokes an MCP key", async () => {
    await ok("/api/v5/keys/openai/share", z.unknown(), {
      method: "POST",
      body: { companyId: "sim-company" },
    })
    let shares = await ok("/api/v5/keys/openai/shares", KeySharesResponseSchema)
    expect(shares.shares).toEqual([
      {
        companyId: "sim-company",
        companyName: "Omni Aura",
        companySlug: "omniaura",
      },
    ])
    await ok("/api/v5/keys/openai/share/sim-company", z.unknown(), {
      method: "DELETE",
    })
    shares = await ok("/api/v5/keys/openai/shares", KeySharesResponseSchema)
    expect(shares.shares).toEqual([])

    const created = await ok("/api/v2/mcp/keys", MCPAPIKeySchema, {
      method: "POST",
      body: { name: "Cursor" },
    })
    const revoke = await ok(
      `/api/v2/mcp/keys/${created.id}`,
      MCPKeyRevokeResponseSchema,
      {
        method: "DELETE",
      }
    )
    expect(revoke.success).toBe(true)
    const keys = await ok("/api/v2/mcp/keys", MCPAPIKeyListResponseSchema)
    expect(keys.keys.find((k) => k.id === created.id)?.revokedAt).toBeTruthy()
    expect(keys.keys.find((k) => k.id === 44)?.revokedAt).toBeNull()
  })

  it("serves provider catalogs and credit packs", async () => {
    for (const provider of [
      "openai",
      "anthropic",
      "chutes",
      "engy",
      "google-ai",
    ]) {
      const catalog = await ok(
        `/api/v5/models/${provider}?page=1&pageSize=50&includeLegacy=false&sort=release_desc`,
        OpenRouterModelsResponseSchema
      )
      expect(catalog.models.length).toBeGreaterThanOrEqual(4)
      expect(catalog.models.every((m) => m.id.startsWith(`${provider}/`))).toBe(
        true
      )
    }
    const search = await ok(
      "/api/v5/models/anthropic?q=anthropic%2Fclaude-opus-5&pageSize=20&includeLegacy=true",
      OpenRouterModelsResponseSchema
    )
    expect(search.models.map((m) => m.id)).toEqual(["anthropic/claude-opus-5"])
    expect(await status("/api/v5/models/unknown-provider", "GET")).toBe(404)

    const packs = await ok(
      "/api/v2/billing/credit-packs",
      CreditPacksResponseSchema
    )
    expect(packs.packs.map((p) => p.tokens)).toEqual([
      5_000_000_000, 20_000_000_000, 50_000_000_000,
    ])
  })
})

describe("simulator Space archive", () => {
  it("refuses an archive without applying the rest of the request", async () => {
    expect(
      await status("/api/v5/admin/apps/omniaura", "PATCH", {
        name: "Renamed while refused",
        archived: true,
      })
    ).toBe(409)
    expect(findApp("omniaura")?.name).toBe("Omni Aura graph")
    expect(findApp("omniaura")?.archived).toBeFalsy()
  })

  it("lets a parent go once its only sub-space is deleted", async () => {
    expect(await status("/api/v5/graphs/ditto/archive", "POST")).toBe(409)
    const removed = await fetchWithDittoHeaders(
      "/api/v5/knowledge-graphs/subnet",
      { method: "DELETE" }
    )
    expect(removed.ok).toBe(true)
    expect(await status("/api/v5/graphs/ditto/archive", "POST")).toBe("ok")
    expect(findApp("ditto")?.archived).toBe(true)
    expect(await status("/api/v5/graphs/ditto/unarchive", "POST")).toBe("ok")
    expect(findApp("ditto")?.archived).toBe(false)
  })

  it("does not archive, list or restore a deleted Space", async () => {
    const removed = await fetchWithDittoHeaders(
      "/api/v5/knowledge-graphs/subnet",
      { method: "DELETE" }
    )
    expect(removed.ok).toBe(true)
    expect(await status("/api/v5/graphs/subnet/archive", "POST")).toBe(404)
    expect(findApp("subnet")?.archived).toBeFalsy()
    // Stand in for a Space archived before it was deleted.
    const tombstoned = findApp("subnet")
    if (!tombstoned) throw new Error("fixture: subnet")
    tombstoned.archived = true
    const archived = await ok(
      "/api/v5/graphs/archived",
      z.object({ spaces: z.array(z.object({ appID: z.string() })) })
    )
    expect(archived.spaces.map((s) => s.appID)).not.toContain("subnet")
    expect(await status("/api/v5/graphs/subnet/unarchive", "POST")).toBe(404)
    // The admin PATCH follows the same rules, a repeat of the current state
    // included.
    expect(
      await status("/api/v5/admin/apps/subnet", "PATCH", { archived: true })
    ).toBe(404)
    expect(await status("/api/v5/graphs/ditto/archive", "POST")).toBe("ok")
  })

  it("is not blocked by a sub-space that became an app", async () => {
    const child = findApp("subnet")
    if (!child) throw new Error("fixture: subnet")
    child.kind = "app"
    expect(await status("/api/v5/graphs/ditto/archive", "POST")).toBe("ok")
  })

  it("reads and partially patches Space thread privacy settings", async () => {
    const schema = z.object({
      appId: z.string(),
      adminCanViewPrivateThreads: z.boolean(),
      privateMemberThreads: z.boolean(),
    })
    const initial = await ok("/api/v5/graphs/ditto/settings", schema)
    expect(initial).toEqual({
      appId: "ditto",
      adminCanViewPrivateThreads: false,
      privateMemberThreads: false,
    })
    const afterFirst = await ok("/api/v5/graphs/ditto/settings", schema, {
      method: "PATCH",
      body: { privateMemberThreads: true },
    })
    expect(afterFirst).toEqual({
      appId: "ditto",
      adminCanViewPrivateThreads: false,
      privateMemberThreads: true,
    })
    const afterSecond = await ok("/api/v5/graphs/ditto/settings", schema, {
      method: "PATCH",
      body: { adminCanViewPrivateThreads: true },
    })
    expect(afterSecond).toEqual({
      appId: "ditto",
      adminCanViewPrivateThreads: true,
      privateMemberThreads: true,
    })
    const readBack = await ok("/api/v5/graphs/ditto/settings", schema)
    expect(readBack).toEqual(afterSecond)
  })
})
