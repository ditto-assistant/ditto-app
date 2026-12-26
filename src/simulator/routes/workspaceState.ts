/**
 * In-memory workspace state for the simulator: companies and their members,
 * invites, domains and join links, developer apps and dedicated graphs (with
 * their keys, shares and transfers), Router endpoints and keys, MCP keys and
 * provider-key shares. Every list endpoint and every write in
 * `workspace*Routes.ts` reads and mutates this one module, so a created
 * company shows up in the company list, a renamed graph is renamed in the
 * Memories picker and a revoked key drops out of the key list.
 *
 * The seeds mirror the fixtures the legacy handlers used to answer inline
 * (Omni Aura, @omniaura, Maya Chen, Company Search, the coding endpoint), so the
 * stability harnesses keep finding the rows they probe.
 */
import {
  agentTeamCompanyName,
  isAgentTeamLaw,
  isAgentTeamScenario,
  LAW_SPACES,
} from "../scenarios/agentTeam"
import { simulatorTimestamp } from "../mockChatState"
import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_USER_ID,
} from "../simulatorConfig"

export const SIM_USER_HANDLE = "mayarivera"
export const MAIN_KG_ID = "user_memories_simulator"

// ---------------------------------------------------------------------------
// Types (plain objects shaped like the API responses)
// ---------------------------------------------------------------------------

export interface SimCompany {
  id: string
  slug: string
  name: string
  description: string
  createdAt: string
  kind: string
  mainKgID: string
  role: string
}

export interface SimMember {
  id: string
  userUid: string
  email: string
  name: string
  handle: string
  role: string
  status: string
  createdAt: string
}

export interface SimInvite {
  id: string
  email: string
  role: string
  status: string
  expiresAt: string
  acceptURL: string
}

export interface SimDomain {
  id: string
  domain: string
  autoJoinRole: string
}

export interface SimMcpRequest {
  id: string
  userUid: string
  requesterName: string
  requesterEmail: string
  mcpServerId: string
  mcpServerName: string
  mcpServerDescription: string
  status: "pending" | "approved"
  requestedAt: string
  reviewedAt: string
  reviewedByUid: string
}

export interface SimInviteLink {
  id: string
  url: string
  token: string
  audience: string
  allowedDomains: string[]
  allowedEmails: string[]
  role: string
  useCount: number
  createdAt: string
  expiresAt: string
  revokedAt: string
  active: boolean
}

export interface SimInvitation {
  companyID: string
  companySlug: string
  companyName: string
  role: string
  inviterUsername: string
  inviterEmail: string
  createdAt: string
}

export interface SimCredits {
  balanceTokens: number
  purchases: Array<{
    id: string
    tokens: number
    cents: number
    createdAt: string
    createdByUid: string
  }>
}

export interface SimMetrics {
  activity?: Array<{
    date: string
    joined: number
    departed: number
    reached: number
    agents: number
    searches: number
    fetches: number
  }>
  currentSubscribers: number
  series: Array<{
    date: string
    new: number
    agents?: number
    cumulative: number
  }>
}

export interface SimAppMetadata {
  description: string
  landingURL: string
  appURL: string
  xURL: string
  youtubeURL: string
  instagramURL: string
  linkedinURL: string
}

/**
 * One developer app (`kind: "app"`) or dedicated graph (`kind: "graph"`).
 * A graph with `companyId` set is company-owned and lists under that
 * company; one without is the caller's personal Space.
 */
export interface SimApp {
  appID: string
  kgID: string
  name: string
  slug: string
  /** Company-relative hierarchy path for company graphs ("ditto/subnet"). */
  path: string
  kind: "app" | "graph"
  companyId: string
  parentAppID: string
  parentGroupId: string
  isMain: boolean
  enabled: boolean
  archived: boolean
  /** When the Space was archived (archive/unarchive simulator routes). */
  archivedAt?: string
  createdAt: string
  metadata: SimAppMetadata
}

export interface SimGraphKey {
  keyID: number
  appID: string
  name: string
  tools: string[] | null
  createdAt: string
  read: string[]
  write: string[]
}

export interface SimGraphShare {
  id: string
  subjectType: string
  subjectId: string
  role: string
  subjectEmail: string
  subjectUsername: string
  subjectName: string
}

export interface SimSpacePrivacySettings {
  adminCanViewPrivateThreads: boolean
  privateMemberThreads: boolean
}

export interface SimOutgoingTransfer {
  transferId: number
  appID: string
  targetUsername: string
  targetType: string
  companyName: string
  expiresAt: string
}

export interface SimIncomingTransfer {
  transferId: number
  appID: string
  graphName: string
  fromUsername: string
  fromEmail: string
  targetType: string
  companyName: string
  createdAt: string
  expiresAt: string
}

export interface SimPublishRequest {
  appId: string
  name: string
  tagline: string
  description: string
  iconUrl: string
  status: string
  reviewNotes: string
  requestedAt: string
  reviewedAt: string | null
}

export interface SimProvisionedGraph {
  alias: string
  kgID: string
  appID: string
  name: string
  role: "viewer" | "editor"
}

export type SimInferenceEndpoint = Record<string, unknown> & {
  id: string
  slug: string
  name: string
  kgId: string
  companyId: string | null
  updatedAt: string
}

export interface SimInferenceKey {
  id: string
  endpointId: string
  name: string
  keyHint: string
  spendPeriod: string
  spendLimitTokens: number | null
  spentTokens: number
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
}

export interface SimMcpKey {
  id: number
  name: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  expiresAt: string | null
  agentId: string | null
}

/** A company the directory (company search, transfers) knows about. */
export interface SimDirectoryCompany {
  id: string
  slug: string
  name: string
}

// ---------------------------------------------------------------------------
// Clock and ids: deterministic, advanced by writes only
// ---------------------------------------------------------------------------

const CLOCK_BASE_MS = Date.parse("2026-09-26T09:00:00.000Z")
let clockTicks = 0
/** Starts above every seeded numeric suffix (sim-invite-1, key 301, ...). */
const ID_BASE = 100
let idCounter = ID_BASE

/** A fixed-base timestamp that moves one minute per write. */
export function workspaceNow(offsetDays = 0): string {
  clockTicks += 1
  return new Date(
    CLOCK_BASE_MS + clockTicks * 60_000 + offsetDays * 86_400_000
  ).toISOString()
}

export function nextWorkspaceId(): number {
  idCounter += 1
  return idCounter
}

export function slugifyHandle(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
}

const emptyMetadata = (): SimAppMetadata => ({
  description: "",
  landingURL: "",
  appURL: "",
  xURL: "",
  youtubeURL: "",
  instagramURL: "",
  linkedinURL: "",
})

// ---------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------

const seedCompanies = (): SimCompany[] => [
  {
    id: "sim-company",
    slug: isAgentTeamScenario() ? "team" : "omniaura",
    name: isAgentTeamScenario() ? agentTeamCompanyName() : "Omni Aura",
    description: "",
    createdAt: simulatorTimestamp,
    kind: "company",
    mainKgID: "app_omniaura_simulator",
    role: "owner",
  },
]

const selfMember = (id: string, role: string, createdAt: string) => ({
  id,
  userUid: SIMULATOR_USER_ID,
  email: SIMULATOR_EMAIL,
  name: SIMULATOR_DISPLAY_NAME,
  handle: SIM_USER_HANDLE,
  role,
  status: "active",
  createdAt,
})

const seedMembers = (): Record<string, SimMember[]> => ({
  "sim-company": [
    selfMember("sim-member-owner", "owner", simulatorTimestamp),
    {
      id: "sim-member-2",
      userUid: "sim-member-2",
      email: "maya@example.com",
      name: "Maya Chen",
      handle: "maya",
      role: "member",
      status: "active",
      createdAt: simulatorTimestamp,
    },
  ],
})

const seedInvites = (): Record<string, SimInvite[]> => ({
  "sim-company": [
    {
      id: "sim-invite-1",
      email: "pending@example.com",
      role: "member",
      status: "pending",
      expiresAt: "2026-12-01T00:00:00.000Z",
      acceptURL: "/companies/join/sim-pending",
    },
  ],
})

const seedDomains = (): Record<string, SimDomain[]> => ({
  "sim-company": [
    { id: "sim-domain-1", domain: "example.com", autoJoinRole: "member" },
  ],
})

const seedMcpRequests = (): Record<string, SimMcpRequest[]> => ({
  "sim-company": [
    {
      id: "sim-mcp-request-1",
      userUid: "sim-member-2",
      requesterName: "Maya Chen",
      requesterEmail: "maya@example.com",
      mcpServerId: "sim-mcp",
      mcpServerName: "Company Search",
      mcpServerDescription: "Search shared memories",
      status: "pending",
      requestedAt: simulatorTimestamp,
      reviewedAt: "",
      reviewedByUid: "",
    },
  ],
})

const seedInviteLinks = (): Record<string, SimInviteLink[]> => ({
  "sim-company": [
    {
      id: "sim-link-1",
      url: "/companies/join/sim-link",
      token: "sim-link",
      audience: "anyone",
      allowedDomains: [],
      allowedEmails: [],
      role: "member",
      useCount: 2,
      createdAt: simulatorTimestamp,
      expiresAt: "",
      revokedAt: "",
      active: true,
    },
  ],
})

const seedMetrics = (): Record<string, SimMetrics> => ({
  "sim-company": {
    currentSubscribers: 7,
    activity: [
      {
        date: "2026-04-03",
        joined: 1,
        departed: 1,
        reached: 5,
        agents: 2,
        searches: 11,
        fetches: 4,
      },
      {
        date: "2026-04-02",
        joined: 5,
        departed: 0,
        reached: 3,
        agents: 1,
        searches: 7,
        fetches: 2,
      },
    ],
    series: [
      { date: "2026-04-01", new: 2, agents: 1, cumulative: 2 },
      { date: "2026-04-02", new: 5, agents: 2, cumulative: 7 },
    ],
  },
})

const seedInvitations = (): SimInvitation[] => [
  {
    companyID: "sim-invited-company",
    companySlug: "northstar",
    companyName: "Northstar Labs",
    role: "member",
    inviterUsername: "alex",
    inviterEmail: "alex@example.com",
    createdAt: simulatorTimestamp,
  },
]

const graph = (
  fields: Partial<SimApp> & Pick<SimApp, "appID" | "kgID" | "name">
): SimApp => ({
  slug: "",
  path: "",
  kind: "graph",
  companyId: "",
  parentAppID: "",
  parentGroupId: "",
  isMain: false,
  enabled: true,
  archived: false,
  createdAt: simulatorTimestamp,
  metadata: emptyMetadata(),
  ...fields,
})

/** `?scenario=agent-team-*`: one company, and for the firm a Space per client. */
const agentTeamApps = (): SimApp[] => [
  graph({
    appID: "omniaura",
    kgID: "app_omniaura_simulator",
    name: agentTeamCompanyName(),
    companyId: "sim-company",
    isMain: true,
  }),
  ...(isAgentTeamLaw() ? LAW_SPACES : []).map((space) =>
    graph({
      appID: space.appID,
      kgID: space.kgID,
      name: space.name,
      slug: space.id,
      path: space.id,
      companyId: "sim-company",
    })
  ),
]

const seedApps = (): SimApp[] =>
  isAgentTeamScenario() ? agentTeamApps() : defaultApps()

const defaultApps = (): SimApp[] => [
  graph({
    appID: "sim-research",
    kgID: "app_sim_research",
    name: "Research",
    slug: "research",
    path: "research",
  }),
  graph({
    appID: "sim-writing",
    kgID: "app_sim_writing",
    name: "Writing",
    slug: "writing",
    path: "writing",
  }),
  graph({
    appID: "omniaura",
    kgID: "app_omniaura_simulator",
    name: "Omni Aura graph",
    companyId: "sim-company",
    isMain: true,
  }),
  graph({
    appID: "ditto",
    kgID: "app_ditto_simulator",
    name: "ditto",
    slug: "ditto",
    path: "ditto",
    companyId: "sim-company",
  }),
  graph({
    appID: "subnet",
    kgID: "app_subnet_simulator",
    name: "subnet",
    slug: "subnet",
    path: "ditto/subnet",
    companyId: "sim-company",
    parentGroupId: "ditto",
  }),
]

const seedGraphKeys = (): SimGraphKey[] => [
  {
    keyID: 301,
    appID: "sim-research",
    name: "Research sync (CI)",
    tools: null,
    createdAt: "2026-09-02T16:20:00.000Z",
    read: ["interview-notes"],
    write: ["research-digest"],
  },
]

const seedIncomingTransfers = (): SimIncomingTransfer[] => [
  {
    transferId: 501,
    appID: "sim-launch-retro",
    graphName: "Launch retro",
    fromUsername: "priya",
    fromEmail: "priya@northstar.example",
    targetType: "user",
    companyName: "",
    createdAt: "2026-09-25T15:30:00.000Z",
    expiresAt: "2026-10-02T15:30:00.000Z",
  },
]

const seedProvisionedGraphs = (): SimProvisionedGraph[] =>
  isAgentTeamScenario() ? [] : defaultProvisionedGraphs()

const defaultProvisionedGraphs = (): SimProvisionedGraph[] => [
  {
    alias: "weather-app",
    kgID: "app_weather_simulator",
    appID: "weather-app",
    name: "Weather app",
    role: "viewer",
  },
]

// A demo inference endpoint so Settings → Router renders its cards. `both`
// billing showcases lowest-cost routing across the caller's keys and Ditto's
// providers. Company-owned so the expanded Developer settings scenario
// exercises the permission query that formerly collapsed the editor.
const seedInferenceEndpoints = (): SimInferenceEndpoint[] => [
  {
    id: "sim-endpoint-coding",
    slug: "coding",
    name: "Coding harness",
    model: "anthropic/claude-sonnet-5",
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
    billingMode: "both",
    routingMode: "cheap",
    companyId: "sim-company",
    createdByUid: SIMULATOR_USER_ID,
    accessPolicy: null,
    kindRoutes: {},
    contextCompaction: "balanced",
    providerOptions: {},
    memoryDepth: 8,
    maxToolRounds: 8,
    recallEnabled: true,
    recordEnabled: true,
    recordTrace: true,
    recordAttachments: true,
    traceRetentionDays: 30,
    toolCompression: true,
    precompactAtTokens: 0,
    resultCompression: "grouped",
    status: "active",
    activation: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-09-06T00:00:00.000Z",
  },
]

const seedInferenceKeys = (): SimInferenceKey[] => [
  {
    id: "sim-inference-key-1",
    endpointId: "sim-endpoint-coding",
    name: "Maya's laptop",
    keyHint: "4f2a",
    spendPeriod: "never",
    spendLimitTokens: null,
    spentTokens: 184_000_000,
    createdAt: "2026-08-02T10:15:00.000Z",
    expiresAt: null,
    lastUsedAt: "2026-09-25T18:42:00.000Z",
    revokedAt: null,
  },
]

const seedMcpKeys = (): SimMcpKey[] => [
  {
    id: 44,
    name: "Codex key",
    createdAt: simulatorTimestamp,
    lastUsedAt: simulatorTimestamp,
    revokedAt: null,
    expiresAt: null,
    agentId: "sim-chat-agent",
  },
]

/** Companies outside the caller's memberships that search can find. */
export const SIM_DIRECTORY_COMPANIES: SimDirectoryCompany[] = [
  { id: "sim-invited-company", slug: "northstar", name: "Northstar Labs" },
  { id: "sim-join-company", slug: "example-team", name: "Example Team" },
  { id: "sim-harbor-company", slug: "harbor", name: "Harbor Analytics" },
  { id: "sim-fieldwork-company", slug: "fieldwork", name: "Fieldwork Studio" },
]

/** Companies Maya's verified email domain may join (Settings -> Companies). */
export const SIM_DOMAIN_JOIN_OPTIONS = [
  {
    id: "sim-join-company",
    slug: "example-team",
    name: "Example Team",
    description: "Available through your verified domain",
    autoJoinRole: "member",
  },
]

// ---------------------------------------------------------------------------
// Live state
// ---------------------------------------------------------------------------

export const workspace = {
  companies: seedCompanies(),
  members: seedMembers(),
  invites: seedInvites(),
  domains: seedDomains(),
  mcpRequests: seedMcpRequests(),
  inviteLinks: seedInviteLinks(),
  metrics: seedMetrics(),
  credits: {} as Record<string, SimCredits>,
  invitations: seedInvitations(),
  apps: seedApps(),
  graphKeys: seedGraphKeys(),
  graphShares: {} as Record<string, SimGraphShare[]>,
  spacePrivacySettings: {} as Record<string, SimSpacePrivacySettings>,
  outgoingTransfers: {} as Record<string, SimOutgoingTransfer>,
  incomingTransfers: seedIncomingTransfers(),
  publishRequests: {} as Record<string, SimPublishRequest>,
  provisionedGraphs: seedProvisionedGraphs(),
  deletedKnowledgeGraphs: new Set<string>(),
  inferenceEndpoints: seedInferenceEndpoints(),
  inferenceKeys: seedInferenceKeys(),
  mcpKeys: seedMcpKeys(),
  keyShares: {} as Record<string, string[]>,
  spaceMcpServers: {} as Record<
    string,
    Array<{
      grantId: string
      spaceAppId: string
      spaceKgId: string
      serverId: string
      name: string
      description: string
      prefix: string
      ownerUid: string
      sharedByHandle: string
      sharedByName: string
      enabled: boolean
      authType: string
      oauthStatus: string
      canRevoke: boolean
      createdAt: string
    }>
  >,
}

/** Restore every seed (tests). */
export function resetWorkspaceSimulatorState(): void {
  clockTicks = 0
  idCounter = ID_BASE
  workspace.companies = seedCompanies()
  workspace.members = seedMembers()
  workspace.invites = seedInvites()
  workspace.domains = seedDomains()
  workspace.mcpRequests = seedMcpRequests()
  workspace.inviteLinks = seedInviteLinks()
  workspace.metrics = seedMetrics()
  workspace.credits = {}
  workspace.invitations = seedInvitations()
  workspace.apps = seedApps()
  workspace.graphKeys = seedGraphKeys()
  workspace.graphShares = {}
  workspace.spacePrivacySettings = {}
  workspace.outgoingTransfers = {}
  workspace.incomingTransfers = seedIncomingTransfers()
  workspace.publishRequests = {}
  workspace.provisionedGraphs = seedProvisionedGraphs()
  workspace.deletedKnowledgeGraphs = new Set()
  workspace.inferenceEndpoints = seedInferenceEndpoints()
  workspace.inferenceKeys = seedInferenceKeys()
  workspace.mcpKeys = seedMcpKeys()
  workspace.keyShares = {}
  workspace.spaceMcpServers = {}
}

// ---------------------------------------------------------------------------
// Shared lookups
// ---------------------------------------------------------------------------

export const findCompany = (id: string) =>
  workspace.companies.find((c) => c.id === id)

export const isManager = (company: SimCompany) =>
  company.role === "owner" || company.role === "admin"

export const findApp = (appID: string) =>
  workspace.apps.find((a) => a.appID === appID)

export const isLiveSimulatorSpaceKG = (kgID: string): boolean =>
  !!kgID &&
  workspace.apps.some(
    (app) =>
      app.kind === "graph" &&
      !app.archived &&
      app.kgID === kgID &&
      !workspace.deletedKnowledgeGraphs.has(app.appID)
  )

export const isLiveSimulatorPersonalSpaceKG = (kgID: string): boolean =>
  !!kgID &&
  workspace.apps.some(
    (app) =>
      app.kind === "graph" &&
      !app.archived &&
      !app.companyId &&
      app.kgID === kgID &&
      !workspace.deletedKnowledgeGraphs.has(app.appID)
  )

export const companyGraphs = (companyId: string) =>
  workspace.apps
    .filter((a) => a.kind === "graph" && a.companyId === companyId)
    .sort((a, b) => Number(b.isMain) - Number(a.isMain))

export const personalGraphs = () =>
  workspace.apps.filter((a) => a.kind === "graph" && !a.companyId)

export function companyCredits(companyId: string): SimCredits {
  workspace.credits[companyId] ??= { balanceTokens: 0, purchases: [] }
  return workspace.credits[companyId]
}

export function companyLifecycle(companyId: string) {
  const owned = workspace.apps.filter((a) => a.companyId === companyId)
  const ownedIDs = new Set(owned.map((a) => a.appID))
  return {
    apps: owned.filter((a) => a.kind === "app").length,
    graphs: owned.filter((a) => a.kind === "graph").length,
    keys: workspace.graphKeys.filter((k) => ownedIDs.has(k.appID)).length,
    members: (workspace.members[companyId] ?? []).length,
    domains: (workspace.domains[companyId] ?? []).length,
  }
}

/** Remove a company and everything it owns. */
export function dropCompany(companyId: string): void {
  const owned = new Set(
    workspace.apps.filter((a) => a.companyId === companyId).map((a) => a.appID)
  )
  workspace.apps = workspace.apps.filter((a) => !owned.has(a.appID))
  workspace.graphKeys = workspace.graphKeys.filter((k) => !owned.has(k.appID))
  workspace.companies = workspace.companies.filter((c) => c.id !== companyId)
  delete workspace.members[companyId]
  delete workspace.invites[companyId]
  delete workspace.domains[companyId]
  delete workspace.mcpRequests[companyId]
  delete workspace.inviteLinks[companyId]
  delete workspace.metrics[companyId]
  delete workspace.credits[companyId]
  for (const provider of Object.keys(workspace.keyShares)) {
    workspace.keyShares[provider] = workspace.keyShares[provider].filter(
      (id) => id !== companyId
    )
  }
}

/** Serialize an app/graph in the AppResponse shape (plus graph fields). */
export function appResponse(app: SimApp) {
  return {
    appID: app.appID,
    name: app.name,
    metadata: { ...app.metadata },
    slug: app.slug || app.appID,
    enabled: app.enabled,
    archived: app.archived,
    kind: app.kind,
    parentAppID: app.parentAppID,
    createdAt: app.createdAt,
    kgID: app.kgID,
    role: "owner",
    path: app.path,
    isMain: app.isMain,
  }
}

export function companyGraphResponse(app: SimApp, role: string) {
  return {
    appID: app.appID,
    kgID: app.kgID,
    name: app.name,
    kind: app.kind,
    role,
    slug: app.slug,
    path: app.path,
    ...(app.parentGroupId ? { parentGroupId: app.parentGroupId } : {}),
    isMain: app.isMain,
  }
}

const kgRole = (companyRole: string) =>
  companyRole === "owner" || companyRole === "admin"
    ? companyRole
    : companyRole === "viewer"
      ? "viewer"
      : "editor"

/**
 * Everything the Memories picker can switch to, in the legacy order: personal
 * Spaces, Main, each company's graphs, then graphs other apps provisioned.
 */
export function accessibleKnowledgeGraphs() {
  const hidden = workspace.deletedKnowledgeGraphs
  // Archived Spaces leave every picker, as on the backend.
  const personal = personalGraphs()
    .filter((g) => !hidden.has(g.appID) && !g.archived)
    .map((g) => ({
      alias: g.slug || g.appID,
      kgID: g.kgID,
      name: g.name,
      appID: g.appID,
      graphSlug: g.slug,
      graphPath: g.path || g.slug,
      isMain: false,
      isCompanyMain: false,
      mode: "personal" as const,
      role: "owner" as const,
      owned: true,
      canRead: true,
      canWrite: true,
    }))
  const main = {
    alias: "main",
    kgID: MAIN_KG_ID,
    isMain: true,
    isCompanyMain: false,
    appID: "",
    graphSlug: "",
    graphPath: "",
    mode: "personal" as const,
    role: "owner" as const,
    owned: true,
    canRead: true,
    canWrite: true,
  }
  const company = workspace.companies.flatMap((c) => {
    if (!c.mainKgID) return []
    const role = kgRole(c.role)
    const canWrite = role !== "viewer"
    return companyGraphs(c.id)
      .filter((g) => !hidden.has(g.appID) && !g.archived)
      .map((g) => ({
        alias: g.isMain ? c.slug : `${c.slug}/${g.path || g.slug}`,
        kgID: g.kgID,
        isMain: false,
        isCompanyMain: g.isMain,
        appID: g.appID,
        graphSlug: g.isMain ? "" : g.slug,
        graphPath: g.isMain ? "" : g.path || g.slug,
        mode: "company" as const,
        role,
        owned: c.role === "owner",
        name: g.name,
        canRead: true,
        canWrite,
        companyID: c.id,
        companySlug: c.slug,
        companyName: c.name,
      }))
  })
  const provisioned = workspace.provisionedGraphs
    .filter((g) => !hidden.has(g.appID))
    .map((g) => ({
      alias: g.alias,
      kgID: g.kgID,
      isMain: false,
      appID: g.appID,
      graphSlug: "",
      mode: "personal" as const,
      role: g.role,
      owned: false,
      name: g.name,
      canRead: true,
      canWrite: g.role === "editor",
    }))
  return [...personal, main, ...company, ...provisioned]
}

/** Removes a Space or app and everything the workspace keeps about it. */
export function removeApp(appID: string) {
  workspace.apps = workspace.apps.filter((a) => a.appID !== appID)
  workspace.graphKeys = workspace.graphKeys.filter((k) => k.appID !== appID)
  delete workspace.graphShares[appID]
  delete workspace.spacePrivacySettings[appID]
  delete workspace.outgoingTransfers[appID]
  delete workspace.publishRequests[appID]
}
