/**
 * Model routing and keys: Settings → Router endpoints and their API keys,
 * trace downloads, MCP API keys, provider-key sharing with a company, and the
 * credit packs on Plans & usage.
 */
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { failure, noContent, route, type SimulatorRoute } from "./router"
import {
  findCompany,
  nextWorkspaceId,
  type SimInferenceEndpoint,
  slugifyHandle,
  workspace,
  workspaceNow,
} from "./workspaceState"

const INFERENCE_BASE_URL = "https://router.heyditto.ai/v1"
const TOKENS_PER_USD = 1_000_000_000

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

/** Fields a PATCH may change; everything else is server-owned. */
const ENDPOINT_EDITABLE = [
  "model",
  "systemPrompt",
  "streamGranularity",
  "spendPeriod",
  "tools",
  "aliases",
  "modelRoutes",
  "modelMode",
  "billingMode",
  "routingMode",
  "kindRoutes",
  "contextCompaction",
  "providerOptions",
  "memoryDepth",
  "maxToolRounds",
  "recallEnabled",
  "recordEnabled",
  "recordTrace",
  "recordAttachments",
  "traceRetentionDays",
  "toolCompression",
  "precompactAtTokens",
  "resultCompression",
  "accessPolicy",
] as const

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/

function applyEndpointInput(
  endpoint: SimInferenceEndpoint,
  body: Record<string, unknown>
) {
  const record: Record<string, unknown> = endpoint
  for (const field of ENDPOINT_EDITABLE) {
    if (body[field] !== undefined) record[field] = body[field]
  }
  if (body.name !== undefined) endpoint.name = text(body.name)
  if (body.spendLimitTokens !== undefined) {
    const limit = Number(body.spendLimitTokens)
    endpoint.spendLimitTokens = limit > 0 ? Math.floor(limit) : null
  }
  if (body.companyId !== undefined)
    endpoint.companyId = text(body.companyId) || null
}

function slugConflict(slug: string, exceptId = "") {
  return workspace.inferenceEndpoints.some(
    (e) => e.slug === slug && e.id !== exceptId
  )
}

const endpointsBody = (kg: string) => {
  const endpoints = workspace.inferenceEndpoints.filter(
    (e) => !kg || e.kgId === kg
  )
  return {
    baseUrl: INFERENCE_BASE_URL,
    endpoints: endpoints.map((e) => ({ ...e })),
    limit: -1,
    used: workspace.inferenceEndpoints.length,
  }
}

const endpointKeys = (endpointId: string) =>
  workspace.inferenceKeys.filter((k) => k.endpointId === endpointId)

const EXPIRY_DAYS: Record<string, number> = {
  "1h": 1 / 24,
  "4h": 4 / 24,
  "8h": 8 / 24,
  "12h": 12 / 24,
  "1d": 1,
  "1w": 7,
  "1mo": 30,
  "3mo": 90,
  "6mo": 180,
  "1y": 365,
}

/** Packs sold through RevenueCat: 1 USD buys 1e9 Ditto tokens. */
const CREDIT_PACKS = [
  {
    id: "credits-5",
    revenueCatProductId: "ditto_credits_5",
    tokens: 5 * TOKENS_PER_USD,
    label: "$5 top-up",
    description: "A few days of everyday chat and search.",
    sortOrder: 10,
  },
  {
    id: "credits-20",
    revenueCatProductId: "ditto_credits_20",
    tokens: 20 * TOKENS_PER_USD,
    label: "$20 top-up",
    description: "Enough for a month of research, agents and coding sessions.",
    sortOrder: 20,
  },
  {
    id: "credits-50",
    revenueCatProductId: "ditto_credits_50",
    tokens: 50 * TOKENS_PER_USD,
    label: "$50 top-up",
    description: "For heavy Router traffic and long agent runs.",
    sortOrder: 30,
  },
]

export const workspaceRouterRoutes: SimulatorRoute[] = [
  // ----- Router endpoints -----
  route("GET", "/api/v5/inference/endpoints", ({ query }) =>
    endpointsBody(query.get("kg") ?? "")
  ),
  route("POST", "/api/v5/inference/endpoints", ({ body }) => {
    const name = text(body.name)
    if (!name) return failure(422, "Give the endpoint a name")
    const slug = text(body.slug) || slugifyHandle(name)
    if (!SLUG_PATTERN.test(slug))
      return failure(422, "Use 2 to 64 lowercase letters, numbers or dashes")
    if (slugConflict(slug))
      return failure(409, `An endpoint named ${slug} already exists`)
    const now = workspaceNow()
    const endpoint: SimInferenceEndpoint = {
      id: `sim-endpoint-${nextWorkspaceId()}`,
      slug,
      name,
      model: "openai/gpt-6-luna",
      kgId: "",
      ownerUid: SIMULATOR_USER_ID,
      systemPrompt: "",
      streamGranularity: "tool",
      spendPeriod: "monthly",
      spendLimitTokens: null,
      spentTokens: 0,
      tools: [],
      aliases: {},
      modelRoutes: {},
      modelMode: "default",
      billingMode: "ditto",
      routingMode: "cheap",
      companyId: null,
      createdByUid: SIMULATOR_USER_ID,
      accessPolicy: null,
      kindRoutes: {},
      contextCompaction: "balanced",
      providerOptions: {},
      memoryDepth: 5,
      maxToolRounds: 8,
      recallEnabled: true,
      recordEnabled: true,
      recordTrace: false,
      recordAttachments: true,
      traceRetentionDays: 30,
      toolCompression: false,
      precompactAtTokens: 0,
      resultCompression: "off",
      status: "active",
      activation: null,
      createdAt: now,
      updatedAt: now,
    }
    applyEndpointInput(endpoint, body)
    workspace.inferenceEndpoints.push(endpoint)
    return { ...endpoint }
  }),
  route("PATCH", "/api/v5/inference/endpoints/:id", ({ params, body }) => {
    const endpoint = workspace.inferenceEndpoints.find(
      (e) => e.id === params.id
    )
    if (!endpoint) return failure(404, "Endpoint not found")
    if (body.kgId !== undefined && body.kgId !== endpoint.kgId)
      return failure(
        400,
        "Move the endpoint's agent into a Ditto to change where it records"
      )
    if (body.slug !== undefined) {
      const slug = text(body.slug)
      if (!SLUG_PATTERN.test(slug))
        return failure(422, "Use 2 to 64 lowercase letters, numbers or dashes")
      if (slugConflict(slug, endpoint.id))
        return failure(409, `An endpoint named ${slug} already exists`)
      endpoint.slug = slug
    }
    if (body.name !== undefined && !text(body.name))
      return failure(422, "Give the endpoint a name")
    applyEndpointInput(endpoint, body)
    endpoint.updatedAt = workspaceNow()
    return { ...endpoint }
  }),
  route("DELETE", "/api/v5/inference/endpoints/:id", ({ params }) => {
    const exists = workspace.inferenceEndpoints.some((e) => e.id === params.id)
    if (!exists) return failure(404, "Endpoint not found")
    workspace.inferenceEndpoints = workspace.inferenceEndpoints.filter(
      (e) => e.id !== params.id
    )
    workspace.inferenceKeys = workspace.inferenceKeys.filter(
      (k) => k.endpointId !== params.id
    )
    return noContent()
  }),

  // ----- Router endpoint keys -----
  route(
    "GET",
    "/api/v5/inference/endpoints/:endpointId/keys",
    ({ params }) => ({
      keys: endpointKeys(params.endpointId).map((k) => ({ ...k })),
    })
  ),
  route(
    "POST",
    "/api/v5/inference/endpoints/:endpointId/keys",
    ({ params, body }) => {
      const endpoint = workspace.inferenceEndpoints.find(
        (e) => e.id === params.endpointId
      )
      if (!endpoint) return failure(404, "Endpoint not found")
      const n = nextWorkspaceId()
      const secret = `ditto_inf_sim${String(n).padStart(4, "0")}q8Zt3kLw9Rb2`
      const days = EXPIRY_DAYS[text(body.expiresIn)] ?? 0
      const limit = Number(body.spendLimitTokens)
      const key = {
        id: `sim-inference-key-${n}`,
        endpointId: endpoint.id,
        name: text(body.name) || "New key",
        keyHint: secret.slice(-4),
        spendPeriod: text(body.spendPeriod) || "never",
        spendLimitTokens: limit > 0 ? Math.floor(limit) : null,
        spentTokens: 0,
        createdAt: workspaceNow(),
        expiresAt: days > 0 ? workspaceNow(days) : null,
        lastUsedAt: null,
        revokedAt: null,
      }
      workspace.inferenceKeys.push(key)
      return { ...key, key: secret }
    }
  ),
  route(
    "DELETE",
    "/api/v5/inference/endpoints/:endpointId/keys/:keyId",
    ({ params }) => {
      const key = workspace.inferenceKeys.find(
        (k) => k.endpointId === params.endpointId && k.id === params.keyId
      )
      if (!key) return failure(404, "Key not found")
      key.revokedAt ??= workspaceNow()
      return noContent()
    }
  ),

  // A signed download of the raw trace. The demo hands back an inline JSON
  // document so nothing leaves the page.
  route("GET", "/api/v5/inference/traces/:traceId/download", ({ params }) => ({
    url: `data:application/json;charset=utf-8,${encodeURIComponent(
      JSON.stringify({
        id: params.traceId,
        endpoint: "coding",
        model: "anthropic/claude-sonnet-5",
        note: "Simulator trace export",
      })
    )}`,
    expiresIn: 900,
  })),

  // ----- provider keys shared with a company -----
  route("GET", "/api/v5/keys/:provider/shares", ({ params }) => ({
    shares: (workspace.keyShares[params.provider] ?? [])
      .map((id) => findCompany(id))
      .filter((c) => c !== undefined)
      .map((c) => ({
        companyId: c.id,
        companyName: c.name,
        companySlug: c.slug,
      })),
  })),
  route("POST", "/api/v5/keys/:provider/share", ({ params, body }) => {
    const company = findCompany(text(body.companyId))
    if (!company) return failure(404, "Company not found")
    const shares = (workspace.keyShares[params.provider] ??= [])
    if (!shares.includes(company.id)) shares.push(company.id)
    return { ok: true, companyId: company.id }
  }),
  route("DELETE", "/api/v5/keys/:provider/share/:companyId", ({ params }) => {
    const shares = workspace.keyShares[params.provider] ?? []
    workspace.keyShares[params.provider] = shares.filter(
      (id) => id !== params.companyId
    )
    return noContent()
  }),

  // ----- MCP API keys -----
  route("GET", "/api/v2/mcp/keys", () => ({
    keys: workspace.mcpKeys.map((k) => ({ ...k })),
  })),
  route("POST", "/api/v2/mcp/keys", ({ body }) => {
    const id = 44 + nextWorkspaceId()
    const days = EXPIRY_DAYS[text(body.expiresIn)] ?? 0
    const key = {
      id,
      name: text(body.name) || `MCP key ${id}`,
      createdAt: workspaceNow(),
      lastUsedAt: null,
      revokedAt: null,
      expiresAt: days > 0 ? workspaceNow(days) : null,
      agentId: text(body.agentId) || null,
    }
    workspace.mcpKeys.unshift(key)
    // A fictional secret shaped like a real one (ditto_mcp_ + 32 characters),
    // so it can appear on camera; built at runtime so it is never a literal.
    const secret = [
      "k7Rq2V",
      String(id).padStart(4, "0"),
      "xLc4vN8mPw3TbZ9hJ6sYdF1",
    ]
    return { ...key, key: ["ditto", "mcp", secret.join("")].join("_") }
  }),
  route("DELETE", "/api/v2/mcp/keys/:keyId", ({ params }) => {
    const key = workspace.mcpKeys.find((k) => k.id === Number(params.keyId))
    if (!key) return failure(404, "Key not found")
    key.revokedAt ??= workspaceNow()
    return { success: true, message: "Key revoked" }
  }),

  // ----- credit packs -----
  route("GET", "/api/v2/billing/credit-packs", () => ({
    packs: CREDIT_PACKS.map((p) => ({ ...p })),
  })),
]
