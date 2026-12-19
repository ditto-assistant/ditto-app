/**
 * Shared API shapes for the Ditto consoles. These mirror the backend v5 JSON
 * views (pkg/api/v5) and the ditto-app zod schemas; fields the backend may omit
 * are optional here and normalized by the client functions.
 */

// ===== companies / organizations =====

export type CompanyKind = "company" | "personal" | string;
export type CompanyRole = "owner" | "admin" | "member" | "viewer" | string;

export type Company = {
  id: string;
  slug: string;
  name: string;
  description: string;
  createdAt: string;
  createdByUid?: string;
  /** 'company' (a real team) or 'personal' (the auto single-owner shell). */
  kind: CompanyKind;
  /** The graph this company's handle resolves to ("" until provisioned). */
  mainKgID: string;
  /** The caller's role in this company; "" when unknown. */
  role: CompanyRole;
  /** Minutes a tool call held on this organization's endpoints waits for a decision; 0 = never expires. */
  toolApprovalExpiryMinutes: number;
};

export type CompanyMember = {
  id: string;
  userUid: string;
  email: string;
  name: string;
  handle: string;
  role: CompanyRole;
  status: "active" | "invited" | "removed" | string;
  /** Org-maintained attributes (external access-control keys); opaque to Ditto. */
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type CompanyInvite = {
  id: string;
  email: string;
  role: CompanyRole;
  status: string;
  expiresAt: string;
  acceptURL: string;
};

/** Claude auto-connect (Enterprise Managed Auth) settings for one organization. */
export type EnterpriseAuth = {
  enabled: boolean;
  /** The one issuer whose identity assertions Ditto trusts; empty until saved. */
  trustedIssuer: string;
  /** "claude" for a Claude-issued issuer URL, "idp" otherwise; empty until saved. */
  issuerKind: "" | "claude" | "idp";
  /** Entered in Claude's "Tenant ID (optional)" field; arrives as aud_tenant. */
  tenantId: string;
  authorizationServer: string;
  mcpServerUrl: string;
  /** Client IDs to register for Ditto in an identity provider. */
  clientIds: string[];
  setupDocsUrl: string;
};

export type CompanyDomain = {
  id: string;
  domain: string;
  autoJoinRole: CompanyRole;
};

export type CompanyInviteLink = {
  id: string;
  url: string;
  token: string;
  audience: "domains" | "emails" | "anyone" | string;
  allowedDomains: string[];
  allowedEmails: string[];
  role: CompanyRole;
  useCount: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string;
  active: boolean;
};

export type CompanyInviteLinkInfo = {
  companyName: string;
  companySlug: string;
  audience: string;
  valid: boolean;
};

export type CompanyInvitation = {
  companyID: string;
  companySlug: string;
  companyName: string;
  role: CompanyRole;
  inviterUsername: string;
  inviterEmail: string;
  createdAt: string;
};

export type CompanyJoinOption = {
  id: string;
  slug: string;
  name: string;
  description: string;
  autoJoinRole: CompanyRole;
};

export type CompanyLifecycleSummary = {
  apps: number;
  graphs: number;
  keys: number;
  members: number;
  domains: number;
};

export type CompanyMergeResult = { target: Company; moved: CompanyLifecycleSummary };

export type CompanyMCPConnectionRequest = {
  id: string;
  userUid: string;
  requesterName: string;
  requesterEmail: string;
  mcpServerId: string;
  mcpServerName: string;
  mcpServerDescription: string;
  status: "pending" | "approved" | string;
  requestedAt: string;
  reviewedAt: string;
  reviewedByUid: string;
};

export type SubscriberSeriesPoint = { date: string; new: number; cumulative: number };
export type CompanySubscriberMetrics = {
  kgID: string;
  currentSubscribers: number;
  series: SubscriberSeriesPoint[];
};

export type UpgradeHandleResult = {
  company: Company;
  newHandle: string;
  mainKgID: string;
  kgOption: string;
};

// ===== graphs ("Spaces") and apps =====

export type AppKind = "app" | "graph" | string;

export type AppMetadata = {
  description: string;
  landingURL: string;
  appURL: string;
  xURL: string;
  youtubeURL: string;
  instagramURL: string;
  linkedinURL: string;
};

export type AppResponse = {
  appID: string;
  name: string;
  slug: string;
  kind: AppKind;
  parentAppID: string;
  enabled: boolean;
  archived: boolean;
  createdAt: string;
  metadata?: AppMetadata;
  /** Per-scope reason shown on the consent screen ({scope: why}). */
  consentRationale?: Record<string, string>;
  /** Returned once at creation. */
  appSecret?: string;
  /** Who may sign in and how the app authenticates; present for managers. */
  access?: AppAccess;
};

/**
 * Who may Sign in with Ditto to an app. `internal` admits the owning
 * organization's members, `shared` also admits the people and organizations it
 * is shared with, `public` admits anyone with a Ditto account.
 */
export type AppVisibility = "internal" | "shared" | "public";

/** `server` apps present their secret at the token endpoint; `public` apps use PKCE alone. */
export type AppClientType = "server" | "public";

export type AppAccess = {
  visibility: AppVisibility;
  clientType: AppClientType;
  /** Members of the owning organization skip the consent screen. */
  trusted: boolean;
  trustedAt?: string;
};

/** One person or organization an app is shared with for sign-in. */
export type AppShare = {
  createdAt: string;
  subjectType: "user" | "company";
  subjectId: string;
  email: string;
  companyName: string;
  /** Outside the app's owning organization. */
  external: boolean;
};

export type AppSharesResponse = {
  visibility: AppVisibility;
  shares: AppShare[];
  externalCount: number;
};

/** Who pays when an app user calls an app-owned endpoint. */
export type AppEndpointBilling = "user" | "sponsor";

/** An inference endpoint attached to a developer app. */
export type AppEndpoint = InferenceEndpoint & { appBilling: AppEndpointBilling };

export type AppEndpointsResponse = {
  endpoints: AppEndpoint[];
  baseUrl: string;
  onBehalfOfHeader: string;
};

/** What the consent screen shows about an app; public, carries no secret. */
export type ConsentProfile = {
  appID: string;
  name: string;
  iconUrl: string;
  description: string;
  landingURL: string;
  appURL: string;
  ownerName: string;
  enabled: boolean;
  rationale: Record<string, string>;
  endpoints: Array<{ slug: string; name: string; model: string; billing: AppEndpointBilling }>;
  callbackOrigins: string[];
};

export type CompanyGraph = {
  appID: string;
  kgID: string;
  name: string;
  kind: AppKind;
  role: string;
  slug: string;
  path: string;
  parentGroupId: string;
  isMain: boolean;
};

export type GraphShare = {
  id: string;
  resourceType?: string;
  resourceId?: string;
  subjectType: "user" | "company" | "agent" | string;
  subjectId: string;
  role: "owner" | "admin" | "editor" | "viewer" | string;
  subjectEmail: string;
  subjectUsername: string;
  subjectName: string;
};

export type GraphKey = {
  keyID: number;
  name: string;
  tools: string[];
  createdAt: string;
};

export type MintedGraphKey = GraphKey & {
  apiKey: string;
  appID: string;
  alias: string;
  kgID: string;
};

export type GraphKeyThread = {
  threadId: string;
  label: string;
  canRead: boolean;
  canWrite: boolean;
};

export type MCPTool = {
  name: string;
  title: string;
  description: string;
  kind: string;
  group: string;
  /**
   * False for a tool the surface catalogues but this account cannot currently
   * use — a feature flag that is off for them. Listed rather than omitted so the
   * picker can explain the absence, but it must not be selectable: choosing it
   * would fail at call time.
   */
  enabled: boolean;
  /** True for a tool whose unattended use parks for approval in the Ditto app. */
  requiresApproval: boolean;
  /**
   * Which connection contributed the tool, when it came from one. Lets a picker
   * group by connection, so an organization's GitHub is distinguishable from
   * someone's personal one. Empty for a first-party Ditto tool.
   */
  mcpServerId?: string;
  /**
   * The side-effect classification, and who decided it: "annotations" means the
   * MCP server declared the behaviour, "catalog" is a first-party tool,
   * "heuristic" means Ditto inferred it from the tool's name. Different
   * evidence, and someone choosing what an endpoint may run should see which.
   */
  tier?: string;
  tierSource?: string;
  /** The registered app that owns the tool (e.g. "slack"), when there is one. */
  appId?: string;
  /**
   * Whose account the tool acts through when an endpoint runs it: "member"
   * (each caller's own — Slack, Gmail, Jira…), "shared" (a connection the
   * organization made once) or "none" (a Ditto tool that needs no account).
   * Undefined from a backend that predates the label.
   */
  connection?: "member" | "shared" | "none";
  /**
   * The slug requiredConnections / optionalConnections take for this tool's
   * account. Empty where the backend cannot enforce Required/Optional for it.
   */
  connectionApp?: string;
};

export type GraphTransferResponse = {
  ok: boolean;
  transferId: number;
  appID: string;
  targetUsername: string;
  targetType: string;
  companyName: string;
  expiresAt: string;
};

export type IncomingGraphTransfer = {
  transferId: number;
  appID: string;
  graphName: string;
  fromUsername: string;
  fromEmail: string;
  targetType: string;
  companyName: string;
  createdAt: string;
  expiresAt: string;
};

export type PublishRequest = {
  appId: string;
  name: string;
  tagline: string;
  description: string;
  iconUrl: string;
  status: "pending" | "approved" | "rejected" | "" | string;
  reviewNotes: string;
  requestedAt: string;
  reviewedAt: string | null;
};

export type TryoutLink = {
  appID: string;
  token: string;
  acceptURL: string;
  enabled: boolean;
  requestedScopes: string[];
  scopesLocked: boolean;
  createdAt: string;
  rotatedAt: string | null;
};

export type AdminScope = {
  key: string;
  resource: string;
  action: "read" | "write" | string;
  description: string;
};

export type AdminScopeCatalog = { scopes: AdminScope[]; all: string };

export type AdminKey = {
  id: number;
  name: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
};

export type CreatedAdminKey = AdminKey & { key: string };

// ===== inference endpoints =====

export type SpendPeriod = "daily" | "weekly" | "monthly" | "yearly" | "never";
export type StreamGranularity = "final" | "tool" | "full";
export type ModelMode = "default" | "passthrough";
export type BillingMode = "ditto" | "byok" | "both";
export type RoutingMode = "cheap" | "fast" | "balanced";
export type EndpointStatus = "active" | "pending_plan" | string;

/** Backend-controlled explanation of why an endpoint cannot serve yet. */
export type EndpointActivation = {
  state: string;
  reason: string;
  requiredTier: number;
  requiredTierName: string;
  priceHint: string;
  message: string;
  url: string;
  endpointUrl?: string;
};

/** "members" = everyone in the organization, "selected" = only the people named on the endpoint. */
export type EndpointAudience = "members" | "selected";
/** Manage stays with owners/admins unless the endpoint names its own maintainers. */
export type EndpointManageAudience = "managers" | "selected";
/** Ranked access one person holds on one endpoint: manage implies mint implies use. */
export type EndpointAccessLevel = "use" | "mint" | "manage";

/**
 * Who may do what on an org-owned endpoint. Managers of the owning
 * organization always pass every level; a manager narrows a level to
 * "selected" and names people in the endpoint's access list.
 */
export type EndpointAccessPolicy = {
  mintKeys: EndpointAudience | string;
  useKeys: EndpointAudience | string;
  manage: EndpointManageAudience | string;
  /** How many people are named on the endpoint. */
  selected: number;
};

/** What the caller may do with one endpoint, resolved by the backend. */
export type EndpointCallerAccess = {
  /** "" when they have no access at all. */
  level: EndpointAccessLevel | "";
  use: boolean;
  mint: boolean;
  manage: boolean;
};

/** One person named on an org endpoint. */
export type EndpointAccessMember = {
  memberUid: string;
  email: string;
  name: string;
  handle: string;
  /** Live organization role, "" once they leave it (the grant stops working). */
  role: string;
  access: EndpointAccessLevel;
  grantedByUid: string;
  createdAt: string;
  updatedAt: string;
};

/** The Access tab's payload. */
export type EndpointAccessResponse = {
  companyId: string;
  policy: EndpointAccessPolicy;
  members: EndpointAccessMember[];
  access: EndpointCallerAccess | null;
  canManage: boolean;
};
export type KeyExpiry =
  | "1h"
  | "4h"
  | "8h"
  | "12h"
  | "1d"
  | "1w"
  | "1mo"
  | "3mo"
  | "6mo"
  | "1y"
  | "never";

/**
 * How much of an old tool result the gateway replaces with a digest before it
 * re-sends a harness transcript. `off` forwards the transcript verbatim.
 */
export type ContextCompaction = "off" | "light" | "balanced" | "aggressive";

/** Idle-compaction mode: off, snapshot (build+serve), auto (also trigger a cold return). */
export type SpeculativeCompaction = "off" | "snapshot" | "auto";
/** One rung of a model's failover ladder. */
export type FailoverStep = {
  /** The model to continue on. */
  model: string;
  /** Pin the upstream ("gm", "openrouter", a registry slug). */
  provider?: string;
  /** Pin one stored BYOK key. */
  keyId?: string;
  /** Pin the leg: the org's own keys, or Ditto credits. */
  billing?: "byok" | "ditto";
};

/**
 * When a session that failed over returns to its primary. Switching empties
 * the prompt cache, so the default is to stay put.
 *
 * - session: stay for the rest of the session
 * - cache-window: go back only while the abandoned cache is still inside its
 *   provider's TTL, the one moment when returning is free
 * - boundary: go back on a new session; in-session compaction boundaries are
 *   not yet wired into failover routing
 * - always: re-evaluate every turn (each switch is a cache miss)
 */
export type FailoverReturn = "session" | "cache-window" | "boundary" | "always";

/** Reasoning ceilings an endpoint may set. "max" is no ceiling, spelled "". */
export type ReasoningCeiling = "low" | "medium" | "high" | "xhigh";

/** The health monitor's standing verdict on one provider/model. */
export type ProviderHealthStatus = {
  provider: string;
  model: string;
  state: "healthy" | "degraded" | "down";
  reason: string;
  since: string;
  windowCalls: number;
  windowErrors: number;
  windowTimeouts: number;
  p95TtftMs: number;
  baselineP95TtftMs: number;
};

/** One active check of an upstream. */
export type ProviderProbeStatus = {
  provider: string;
  model: string;
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  error: string;
  probedAt: string;
};

/**
 * GET /inference/endpoints/{id}/status — the health of what the endpoint
 * routes to. Named health rather than status because status already means
 * the endpoint's own liveness (active | pending_plan).
 */
export type EndpointHealth = {
  checkedAt: string;
  model: string;
  failoverReturn: string;
  degraded: boolean;
  providers: ProviderHealthStatus[];
  probes: ProviderProbeStatus[];
};

/** A status-webhook subscription. The secret is returned once, on create. */
export type EndpointWebhook = {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
  description: string;
  lastError: string;
  consecutiveFailures: number;
  lastDeliveredAt?: string;
  lastFailedAt?: string;
  createdAt: string;
  /** Present only in the response that created it. */
  secret?: string;
};

export type InferenceEndpoint = {
  id: string;
  companyId: string;
  slug: string;
  name: string;
  model: string;
  kgId: string;
  systemPrompt: string;
  streamGranularity: StreamGranularity;
  spendPeriod: SpendPeriod;
  spendLimitTokens: number | null;
  spentTokens: number;
  tools: string[];
  aliases: Record<string, string>;
  modelRoutes: Record<string, string>;
  /**
   * Request archetype (`aside`, `compaction`, …) → the provider model that
   * serves it, applied after the requested id resolves. New endpoints start
   * with asides, probes and compactions pinned to cheaper models.
   */
  kindRoutes: Record<string, string>;
  /**
   * Model a coding harness's sub-agent asked for → the model it runs on
   * instead (`*` for any other model). Only sub-agent turns move; the main
   * loop keeps what it asked for, and an archetype pin still wins.
   */
  subagentRoutes: Record<string, string>;
  modelMode: ModelMode;
  billingMode: BillingMode;
  /** cheap | fast | balanced — absent on backends without routing modes. */
  routingMode: RoutingMode;
  /**
   * Cross-model failover ladder, keyed by the model a harness asks for. A
   * step may name a DIFFERENT model on purpose: resuming an abandoned
   * session on the same expensive model elsewhere starts from a cold prompt
   * cache and costs a fortune.
   */
  failover?: { enabled: boolean; model: string; maxCostUsd: number };
  failoverPolicy: Record<string, FailoverStep[]>;
  /** When a session that moved goes back to its primary model. */
  failoverReturn: FailoverReturn;
  /**
   * The most reasoning any request on this endpoint may ask a provider for;
   * "" is no ceiling. A request above it is served at the highest level the
   * model accepts at or below it, and the caller sees an ordinary response.
   * Changing it on an organization endpoint needs the organization's
   * owner/admin role.
   */
  reasoningCeiling?: ReasoningCeiling | "";
  providerOptions: Record<string, unknown>;
  /** Private upstream controls are exposed only to the pilot endpoint owner. */
  privateUpstreamRoutingAllowed?: boolean;
  /** The fixed private source can serve authenticated Review calls on this endpoint. */
  privateImpalaReviewAllowed?: boolean;
  contextCompaction: ContextCompaction;
  /**
   * Idle compaction: while a session sits past the provider cache lifetime the
   * gateway summarises it on its own model (a warm read, not a cold write) and,
   * under "auto", nudges a cold return to compact from that snapshot.
   */
  speculativeCompaction: SpeculativeCompaction;
  memoryDepth: number;
  maxToolRounds: number;
  recallEnabled: boolean;
  /**
   * Advertise search_tools + run_code instead of one schema per tool, and run
   * the orchestration in Ditto's sandbox rather than on the caller's machine.
   * Default on: an endpoint exists to be driven by an agent, and the sandbox is
   * the interesting default for one.
   */
  codeMode: boolean;
  /**
   * What happens when a gated tool is called: "off" runs it, "warn" runs it and
   * records what would have been held, "park" holds it for an owner or admin.
   * New endpoints default to park; endpoints that predate the policy were
   * backfilled to warn so their behaviour did not change under them.
   */
  toolApprovalMode: string;
  /** Gated tools this endpoint may run unattended. Still recorded. */
  autoApproveTools: string[];
  /**
   * Native MCP (`heyditto claude --mcp`): the coding agent's own permission
   * prompts, and its bypass mode, replace the approval policy for calls made
   * over /v1/mcp. Deny rules still apply; the router surface keeps the policy.
   * Manager-only on an organization endpoint.
   */
  clientApprovals: boolean;
  /**
   * Connected apps (tool prefixes such as "jira") every caller must bring from
   * their own account. Those apps' tools then run only as the caller: never as
   * the organization's server of the same name or the owner's connection. A
   * caller who has not connected one is refused with a link to connect it.
   */
  requiredConnections: string[];
  /**
   * Connected apps each caller MAY bring from their own account. Pinned exactly
   * like `requiredConnections` — the tools run only as the caller, never on the
   * shared connection — but a caller who has not connected one is not refused;
   * they simply have none of its tools. Never overlaps `requiredConnections`.
   * Undefined when the backend predates the field, so the console can say
   * "optional" is not available rather than pretend to save it.
   */
  optionalConnections?: string[];
  /**
   * The owner's provider keys this endpoint may route on: personal key ids for
   * a personal endpoint, the organization's vault key ids for an
   * organization's. Empty means every enabled key. Whether Ditto's balance
   * covers what they cannot serve is `billingMode` (`both` vs `byok`).
   */
  providerKeyIds: string[];
  recordEnabled: boolean;
  recordTrace: boolean;
  recordAttachments: boolean;
  /** "" on personal endpoints or older backends. */
  createdByUid: string;
  /** Endpoint-wide default service account keys attribute to unless minted as another. */
  serviceAccountId: string;
  serviceAccountName: string;
  status: EndpointStatus;
  activation: EndpointActivation | null;
  /** null on personal endpoints and on backends without access controls. */
  accessPolicy: EndpointAccessPolicy | null;
  /** The caller's own rights; null when the backend did not resolve them. */
  access: EndpointCallerAccess | null;
  createdAt: string;
  updatedAt: string;
  /** RFC3339, on archived endpoints only (`inferenceAPI.listArchived`). */
  archivedAt?: string;
};

/** A router writes sessions to one Ditto and may read from several. */
export type EndpointAgentTarget = { agentId: string; kgId: string };

export type EndpointAgentScope = {
  writeAgent: EndpointAgentTarget | null;
  readScope: "legacy" | "agents";
  readAgents: EndpointAgentTarget[];
};

export type EndpointAgentScopeInput = {
  writeAgent: EndpointAgentTarget;
  readAgents: EndpointAgentTarget[];
};

/** Owner-only private policy, atomically patched without replacing provider defaults. */
export type PrivateUpstreamRoutingRoute = (
  | { keyId: string; sourceId?: never }
  | { keyId?: never; sourceId: "impala-review" }
) & {
  weight: number;
  model?: string;
  requestsPerMinute?: number;
  fallbackOnly?: boolean;
};

export type PrivateUpstreamRoutingPolicy = {
  enabled: boolean;
  routes: PrivateUpstreamRoutingRoute[];
};

export type InferenceEndpointInput = Partial<
  Pick<
    InferenceEndpoint,
    | "slug"
    | "name"
    | "model"
    | "kgId"
    | "companyId"
    | "serviceAccountId"
    | "systemPrompt"
    | "streamGranularity"
    | "spendPeriod"
    | "tools"
    | "aliases"
    | "modelRoutes"
    | "kindRoutes"
    | "subagentRoutes"
    | "modelMode"
    | "billingMode"
    | "routingMode"
    | "failover"
    | "failoverPolicy"
    | "failoverReturn"
    | "reasoningCeiling"
    | "providerOptions"
    | "contextCompaction"
    | "speculativeCompaction"
    | "memoryDepth"
    | "maxToolRounds"
    | "codeMode"
    | "toolApprovalMode"
    | "autoApproveTools"
    | "clientApprovals"
    | "requiredConnections"
    | "optionalConnections"
    | "providerKeyIds"
    | "recallEnabled"
    | "recordEnabled"
    | "recordTrace"
    | "recordAttachments"
  >
> & { spendLimitTokens?: number; privateUpstreamRouting?: PrivateUpstreamRoutingPolicy };

export type InferenceEndpointsResponse = {
  baseUrl: string;
  endpoints: InferenceEndpoint[];
  /** -1 = unlimited */
  limit: number;
  used: number;
};

export type InferenceKey = {
  id: string;
  /** True when this key is restricted to an existing conversation. */
  sessionBound?: boolean;
  endpointId: string;
  /** Set on keys of org-owned endpoints. */
  companyId: string;
  mintedByUid: string;
  /** The service account the key runs as, when minted as one. */
  serviceAccountId: string;
  serviceAccountName: string;
  name: string;
  keyHint: string;
  key?: string;
  spendPeriod: SpendPeriod;
  spendLimitTokens: number | null;
  spentTokens: number;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export type InferenceKeyInput = {
  name?: string;
  expiresIn?: KeyExpiry;
  spendPeriod?: SpendPeriod;
  spendLimitTokens?: number;
  /** Mint the key as a service account; spend is attributed to it, not the minter. */
  serviceAccountId?: string;
};

/**
 * A non-human principal spend is attributed to. Lives in an organization
 * (companyId set) or in one person's account (companyId empty).
 */
export type ServiceAccount = {
  id: string;
  serviceUid: string;
  companyId: string;
  ownerUid: string;
  name: string;
  description: string;
  status: "active" | "disabled" | string;
  createdByUid: string;
  liveKeys: number;
  /** The account's own budget across every key and endpoint it runs on; null limit = none. */
  spendLimitTokens: number | null;
  spendPeriod: SpendPeriod;
  spentTokens: number;
  createdAt: string;
  disabledAt: string | null;
};

export type ServiceAccountInput = {
  companyId?: string;
  name?: string;
  description?: string;
  status?: "active" | "disabled";
  /** 0 clears the budget. */
  spendLimitTokens?: number;
  spendPeriod?: SpendPeriod;
};

/** Move the caller's own past usage on an endpoint (optionally one key) onto a service account. */
export type ReattributeInput = {
  endpointId: string;
  keyId?: string;
  /** 0 = everything on record. */
  sinceDays: number;
};

export type ReattributeResult = {
  since: string;
  until: string;
  sessions: number;
  savings: number;
  calls: number;
  spend: number;
};

export type InferenceTool = MCPTool;

export type InferenceSession = {
  id: string;
  endpointId: string;
  sessionKey: string;
  systemPromptHash: string;
  artifactId?: string;
  threadId: string;
  harness: string;
  keyId?: string;
  model: string;
  traceBytes: number;
  turnCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  /** Who the session's spend is attributed to: a member uid or a service account's svc_ uid. */
  principalUid: string;
  principalKind: "user" | "service" | string;
  principalName: string;
};

export type InferenceTrace = {
  id: string;
  sessionId: string;
  model: string;
  requestedModel: string;
  provider: string;
  finishReason: string;
  kind: string;
  api: string;
  bytes: number;
  /** TOTAL input for the turn, prompt-cache reads and writes included. */
  promptTokens: number;
  completionTokens: number;
  dittoTokenCost: number;
  turnIndex: number;
  toolCalls: number;
  memoryInjected: number;
  createdAt: string;
  /**
   * Which ledger produced `dittoTokenCost`: `exact_cost` | `services_row` |
   * `list_price` | `byok_estimate` | `unpriced` | `app_spend` | `org_credits`.
   * A `byok_estimate` is a list-price estimate, NOT money that changed hands.
   */
  costBasis?: string;
  /**
   * Prompt-cache reads and writes, each a SUBSET of `promptTokens`. Uncached
   * input is `promptTokens - cachedInputTokens`.
   *
   * ABSENT MEANS UNKNOWN, NOT ZERO: the provider reported no cache figure for
   * this turn. Never default these to 0 for display or aggregation — that
   * asserts a 0% hit rate over traffic that is usually ~99% cached.
   */
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  /**
   * The rate card the SERVING provider published for this model when the
   * turn ran (GM's own card on a GM route), USD per million tokens. Evidence
   * for what the provider charged, component by component — NOT the card
   * `dittoTokenCost` was struck at: a BYOK estimate uses the vendor's list
   * price and a Ditto-billed turn may carry a markup, so the two need not
   * agree. `cachedInputPerMillion` is absent when the model publishes no
   * cache-read rate, in which case cached tokens are valued at `inputPerMillion`.
   */
  inputPerMillion?: number;
  cachedInputPerMillion?: number;
  outputPerMillion?: number;
  /** What the provider itself reported charging: upstream expense. */
  providerCostUsd?: number;
};

export type InferenceTracesResponse = {
  session: InferenceSession;
  traces: InferenceTrace[];
  systemPromptUrl?: string;
};

export type InferenceModelSeen = {
  requested: string;
  resolvedModel: string;
  count: number;
  lastSeenAt: string;
  kinds: Record<string, number>;
  /** Requests a harness sub-agent made under this id, and their archetypes. */
  subagentCount: number;
  subagentKinds: Record<string, number>;
  /** The sub-agent rule this id matches today (`*` for the catch-all), and its target ("" = keeps the model). */
  subagentRule: string;
  subagentModel: string;
};

/** One savings strategy's totals over the window (`kind_route`, `context_compaction`, …). */
export type InferenceSavingsLine = {
  strategy: string;
  requests: number;
  tokensSaved: number;
  usdSaved: number;
};

/**
 * Read-time estimate of how much longer coding sessions run thanks to the
 * context Ditto reclaimed: reclaimedContextTokens / tokensPerTurn turns, where
 * tokensPerTurn is the endpoint's own observed prompt size when it has recorded
 * turns (usingObserved) and the estTokensPerTurn heuristic otherwise.
 */
export type SessionLongevity = {
  reclaimedContextTokens: number;
  estimatedTurnsAdded: number;
  tokensPerTurn: number;
  estTokensPerTurn: number;
  observedTokensPerTurn: number;
  usingObserved: boolean;
  observedTurns: number;
  observedSessions: number;
  tracedTurns: number;
  percentLonger: number;
};

/**
 * The prompt-cache keepalive's ledger over the window. An episode is one idle
 * session the Router kept warm. A resume is "rescued" when its cache would have
 * expired without the replays, and earns gainUsd (the prefix rewrite avoided).
 * Every replay costs replayUsd whether or not the session came back, so netUsd
 * (gainUsd - replayUsd) can be negative.
 */
export type CacheKeepalive = {
  episodes: number;
  resumed: number;
  rescued: number;
  replays: number;
  gainUsd: number;
  replayUsd: number;
  netUsd: number;
};

/** What Ditto Router saved one endpoint over a trailing window, next to what it billed. */
export type InferenceSavings = {
  windowDays: number;
  /** First request in this endpoint's billing ledger; older endpoint counters may predate it. */
  trackedSince: string | null;
  requests: number;
  tokensSaved: number;
  usdSaved: number;
  usdBilled: number;
  /** Present on settlement-aware backends; older responses have unknown provenance. */
  actualRequests?: number;
  estimatedRequests?: number;
  unpricedRequests?: number;
  actualUsd?: number;
  estimatedUsd?: number;
  /** usdSaved / (usdSaved + usdBilled); 0 when nothing was billed or saved. */
  savedShare: number;
  byStrategy: InferenceSavingsLine[];
  sessionLongevity: SessionLongevity;
  /** Absent when no session on the endpoint was kept warm in the window. */
  cacheKeepalive: CacheKeepalive | null;
};

// ===== agents =====

export type AgentAccount = {
  id: string;
  agentUserID: string;
  agentCaller: string;
  status: "active" | "paused" | "revoked" | string;
  readonly: boolean;
  readScope: "all" | "restricted" | string;
  createdAt: string;
  claimedAt: string | null;
  lastUsedAt: string | null;
  threadGrantCount: number;
};

export type ChatAgentConnection = {
  id: string;
  agentId: string;
  kind: "mcp_api_key" | "mcp_oauth" | "inference_endpoint" | "connector" | string;
  refId: string;
  name: string;
  sessionCooldownSeconds: number;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  /** Plaintext key, present once when the connection minted a new MCP key. */
  key?: string;
};

export type ChatAgent = {
  id: string;
  kind: string;
  name: string;
  mainThreadId: string;
  kgId: string;
  status: string;
  pinned: boolean;
  threadCount: number;
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
  metadata: Record<string, unknown>;
  connections: ChatAgentConnection[];
};

export type MCPKey = {
  id: number;
  name: string;
  key?: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  agentId: string | null;
};

// ===== account =====

export type EntitlementUsage = { resource: string; limit: number; used: number };
export type EntitlementsResponse = { tier: number; entitlements: EntitlementUsage[] };

export type SessionUser = { userID: string; email: string; emailVerified: boolean };

export type BackroomAccess = { role: string; allowed?: boolean } & Record<string, unknown>;

// ===== provider telemetry =====

/** Private quote scenarios; never substitute these for provider receipts or the Ditto bill. */
export type ImpalaCostReport = {
  standardEstimate?: {
    estimatedCostUsd: number | null;
    estimatedSavingsUsd: number | null;
    billingStartsAt: string;
    billingTimezone: string;
    sourceUrl: string;
    waivedCalls: number;
    billableCalls: number;
    billableUsageCalls: number;
    inputPerMillion: number;
    cachedInputPerMillion: number;
    outputPerMillion: number;
  };
  reportedCostUsd: number | null;
  reportedSavingsUsd: number | null;
  openRouterUsd: number | null;
  scenarios: {
    tier: string;
    inputPerMillion: number;
    cachedInputPerMillion: number;
    outputPerMillion: number;
    estimatedCostUsd: number;
    estimatedSavingsUsd: number | null;
  }[];
  quoteSource: string;
  quoteDate: string;
  calls: number;
  usageCalls: number;
  reportedCostCalls: number;
  tierSelectionAvailable: boolean;
};

/** Provider attempts are separate from client calls and carry no billing. */
export type EndpointProviderAttempts = {
  attempts: number;
  failures: number;
  rateLimited: number;
  timeouts: number;
  localAdmissionsDenied: number;
  ttftSamples: number;
  p50TtftMs: number;
  p95TtftMs: number;
  bufferedSamples: number;
  p50BufferedMs: number;
  p95BufferedMs: number;
};

export type EndpointProviderStat = {
  provider: string;
  providerModel: string;
  calls: number;
  errors: number;
  p50TtftMs: number;
  p95TtftMs: number;
  p50TokensPerS: number;
  avgCostMillicentsPer1k: number;
  /** TOTAL input over the window, prompt-cache reads included. */
  promptTokens: number;
  completionTokens: number;
  /** Upstream cost the providers reported, summed over `costCalls` calls. */
  costMillicents: number;
  /** Prompt-cache reads, a SUBSET of `promptTokens`. */
  cachedTokens: number;
  /**
   * Coverage. A provider that reports no cache figure contributes nothing to
   * `cachedTokens`, so a hit rate over ALL calls drifts towards 0% as
   * unreported calls accumulate and reads as "caching stopped working".
   * `cachedTokensPromptTokens` is the only honest denominator, and
   * `cachedTokensCalls` of `calls` says how much of the window it covers.
   */
  cachedTokensCalls: number;
  cachedTokensPromptTokens: number;
  /** Denominator for `costMillicents` and `avgCostMillicentsPer1k`. */
  costCalls: number;
  /** Successful client calls with recorded end-to-end duration. */
  durationSamples: number;
  p50DurationMs: number;
  p95DurationMs: number;
  /**
   * Upstream cost by component over the endpoint's RECORDED turns for this
   * provider × model, absent when none were recorded in the window. A
   * different population from `calls` (telemetry counts every call; traces
   * only turns the endpoint records), so it sits beside the row, not in it.
   */
  costBreakdown?: TraceCostBreakdown;
  /** Absent when endpoint-scoped attempt telemetry is unavailable. */
  attempts?: EndpointProviderAttempts;
  /** Only returned to the configured Impala pilot user. */
  impalaCosts?: ImpalaCostReport;
};

/**
 * Recorded turns valued component by component, each turn at the rate card
 * recorded on it. The USD figures cover `pricedTurns` only and sum to what the
 * cards say; `providerCostUsd` is the provider's own figure for
 * `providerCostTurns` of those turns and is deliberately not reconciled here.
 */
export type TraceCostBreakdown = {
  turns: number;
  pricedTurns: number;
  /** Input split three ways on cache-reporting turns; `unsplitInputTokens` is the input of turns that reported nothing about the cache. */
  freshInputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  unsplitInputTokens: number;
  outputTokens: number;
  /** Cache writes are valued at the input rate: the card carries no write rate. */
  freshInputUsd: number;
  cachedInputUsd: number;
  cacheWriteUsd: number;
  unsplitInputUsd: number;
  outputUsd: number;
  /** Priced turns whose card had no cache-read rate; their reads are in `cachedInputUsd` at the input rate. */
  cachedAtInputRateTurns: number;
  providerCostTurns: number;
  providerCostUsd: number;
};

// ===== provider keys (BYOK) =====

/** One entry of the provider catalog: legacy `id` or registry `slug`. */
export type ProviderCatalogEntry = {
  slug: string;
  displayName: string;
  category: string;
  kind: string;
  status: string;
  keyType: string;
  docsUrl: string;
  keyPrefixHints: string[];
  /** JSON-schema-like description of template params (account_id, base_url …); {} when none. */
  paramSchema: Record<string, unknown>;
  /** True when the entry came from the provider registry (backend supports templateParams). */
  registry: boolean;
};

export type PersonalProviderKey = {
  /** Stable key id; "" on backends that predate per-key ids. */
  id: string;
  provider: string;
  /** Names the key within its provider ("" for the original key). */
  label: string;
  keyHint: string;
  keyType: string;
  configured: boolean;
  enabled: boolean;
  metadata: Record<string, unknown>;
};

export type ProviderKeyShare = { companyId: string; companyName: string; companySlug: string };

export type CompanyProviderKey = {
  id: string;
  provider: string;
  catalogSlug: string;
  keyHint: string;
  keyType: string;
  baseUrlOverride: string;
  templateParams: Record<string, unknown>;
  source: "direct" | "shared" | string;
  sharedFromUid: string;
  addedByUid: string;
  priority: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
};

export type CompanyKeyEvent = {
  id: number;
  keyId: string;
  actorUid: string;
  event: string;
  provider: string;
  meta: Record<string, unknown>;
  createdAt: string;
};

export type CompanyProviderKeysResponse = {
  keys: CompanyProviderKey[];
  events: CompanyKeyEvent[];
  canManage: boolean;
};

export type CompanyProviderKeyInput = {
  provider: string;
  catalogSlug?: string;
  key: string;
  keyType?: string;
  baseUrlOverride?: string;
  templateParams?: Record<string, unknown>;
  priority?: number;
};

export type CompanyProviderKeyPatch = {
  enabled?: boolean;
  priority?: number;
  key?: string;
  templateParams?: Record<string, unknown>;
};

// ===== org credits =====

export type AllowancePeriod = "daily" | "weekly" | "monthly" | "never";

export type CompanyAllowance = {
  memberUid: string;
  period: AllowancePeriod | string;
  limitTokens: number | null;
  usedTokens: number;
  windowStart: string;
  enabled: boolean;
  grantedByUid: string;
};

export type CompanyPurchase = {
  id: number;
  paymentId: string;
  createdByUid: string;
  cents: number;
  tokens: number;
  createdAt: string;
};

export type CompanyCredits = {
  balanceTokens: number;
  balanceMillicents: number;
  allowances: CompanyAllowance[];
  purchases: CompanyPurchase[];
  canManage: boolean;
  ownerWalletOnly?: boolean;
};

export type CompanyUsageGroup = "member" | "endpoint" | "provider" | "leg";

export type CompanyUsageRow = {
  bucket: string;
  /** Member buckets only: the person's or service account's display name, and which it is. */
  bucketLabel?: string;
  bucketKind?: "user" | "service" | string;
  calls: number;
  dittoTokens: number;
  listPriceTokens: number;
  byokListPriceTokens: number;
  promptTokens: number;
  completionTokens: number;
};

/** One hit of the console people picker (`GET /api/v5/users/search`). */
export type UserSearchHit = {
  uid: string;
  handle: string;
  name: string;
  /** Disclosed only for people inside the organization in context or on an exact email match. */
  email: string;
  /** Outside the organization in context — Google Workspace style warning. */
  external: boolean;
};

/** A Ditto's current pending ownership transfer (`GET /api/v5/admin/apps/{id}/transfer`). */
export type PendingGraphTransfer = {
  transferId: number;
  appID: string;
  targetType: "user" | "company" | string;
  targetUsername: string;
  targetEmail: string;
  companyName: string;
  companySlug: string;
  createdAt: string;
  expiresAt: string;
};

/**
 * An MCP connection an organization owns. Header values are deliberately absent
 * — a read reports which header names are set, never what is in them.
 */
export interface MCPConnectionConfig {
  url: string;
  authType: string;
  headerNames: string[];
}

export interface MCPConnection {
  id: string;
  companyId: string;
  name: string;
  description: string;
  transport: string;
  /**
   * The stable tool namespace. Every tool from this connection dispatches as
   * `<prefix>__<tool>`, which is what an endpoint's tool selection stores, so it
   * is assigned once and never changes — renaming the connection is cosmetic.
   */
  prefix: string;
  /** Who ran the connect flow. The organization owns it; this is provenance. */
  connectedByUid: string;
  /** "not_connected" | "connected" | "expired" for OAuth; empty otherwise. */
  oauthStatus: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string;
  config: MCPConnectionConfig;
}

export interface MCPConnectionList {
  connections: MCPConnection[];
  canManage: boolean;
}

export interface MCPConnectionInput {
  name?: string;
  description?: string;
  transport?: string;
  enabled?: boolean;
  config?: {
    url?: string;
    authType?: string;
    /** Write-only. Values are stored encrypted and never read back. */
    headers?: Record<string, string>;
  };
}

/** One gated tool call held for a human. */
export interface ToolApproval {
  requiresPasskey?: boolean;
  id: string;
  status: string;
  surface: string;
  endpointId: string;
  companyId: string;
  sessionId: string;
  /**
   * Every call one inbound request parked shares a requestId. A single
   * `run_code` script can hold several tools, and to the person deciding those
   * are one decision, not several.
   */
  requestId: string;
  seq: number;
  toolName: string;
  toolTitle: string;
  mcpServerId: string;
  summary: string;
  /**
   * Why it was held and who decided: `tierSource: "annotations"` means the MCP
   * server declared the tool destructive, `"heuristic"` means Ditto inferred it
   * from the name. Different levels of confidence, worth showing.
   */
  tier: string;
  tierSource: string;
  /**
   * Whose agent made the call, when that is not the endpoint's owner. An
   * organization endpoint can be called with keys its members minted, so this
   * is often somebody other than the person who has to answer for it — and
   * "who did this" is the first question asked of a held delete. It grants no
   * authority to decide: the server authorizes against the endpoint's owner
   * plus the organization's managers.
   */
  calledByUid?: string;
  /**
   * Who answered. On an organization endpoint that is usually neither the
   * endpoint's owner nor the caller, so a queue that omitted it could not tell
   * an operator who approved a delete.
   */
  decidedByUid?: string;
  /**
   * How the call came to run: `approved` (a person said yes), `auto_allowed`
   * (the tool is on the endpoint's always-allow list), `warn` (gated tool on a
   * warn-mode endpoint), `auto` (needed no decision — a read). Empty for a call
   * that is still held, was declined, or expired; `status` says which.
   */
  resolution: string;
  arguments?: unknown;
  result?: unknown;
  error: string;
  createdAt: string;
  expiresAt: string;
  executedAt?: string;
  /**
   * Present when approving this call did NOT run it (DITTO-1337): the app
   * marks the action destructive, so the approval filed a second confirmation
   * instead. `status` then reads `awaiting_confirmation` until that settles,
   * and `error` says why it has not run.
   */
  confirmation?: ToolApprovalConfirmation;
}

/** The second confirmation an approved call is waiting on. */
export interface ToolApprovalConfirmation {
  /** awaiting_confirmation, approved, denied, expired, failed or not_filed. */
  status: string;
  proposalId: string;
  /**
   * The only person who can confirm it: the account the action runs as (the
   * call's caller), not necessarily whoever approved the held call.
   */
  confirmerUid: string;
  appName: string;
  actionName: string;
  /** When it lapses unconfirmed; "" when unknown. */
  expiresAt: string;
  /**
   * Set when the call's own user approved it and that approval was applied as
   * this confirmation (one approval is enough only for them), with when.
   */
  confirmedByUid: string;
  confirmedAt: string;
  /** The existing connected-app action routes; "" once it is no longer awaiting. */
  approvePath: string;
  denyPath: string;
}

/** One app an endpoint requires, as seen by the signed-in person. */
export type RequiredConnection = {
  app: string;
  name: string;
  /** Where that person connects the app in their own Ditto account. */
  connectUrl: string;
  connected: boolean;
  /** False for an optional app; a backend that predates optional apps reports only required ones. */
  required: boolean;
};

export type EndpointConnections = {
  connections: RequiredConnection[];
  /** False when the connected apps could not be read; `connected` is then unknown. */
  known: boolean;
};

/**
 * A connection whose tools are MISSING from a catalog because it could not be
 * opened.
 *
 * Without this the absence is indistinguishable from the server simply having
 * no tools: the request succeeds and carries a shorter list. That is exactly
 * how a server the Connections screen called "connected" showed an empty tool
 * list with no error anywhere.
 */
export interface UnavailableToolSource {
  /** The user_mcp_servers row id. */
  serverId: string;
  /** The connection's display name, as the person named it. */
  name: string;
  /** The tool namespace its tools would have carried, e.g. `sn118_backroom`. */
  prefix: string;
  /**
   * Stable machine code. `oauth_not_connected` needs a reconnect;
   * `oauth_error` may be transient and worth retrying.
   */
  reason: string;
  /** Where to reauthorize it; empty when the server names nowhere to go. */
  reconnectUrl: string;
  /** True when the viewer owns the connection and can repair it themselves. */
  personal: boolean;
}

/** An endpoint's own tool catalog, resolved from the endpoint rather than the caller. */
export interface EndpointToolCatalog {
  tools: MCPTool[];
  selected: string[];
  toolApprovalMode: string;
  autoApproveTools: string[];
  /** Connections that could not be opened, so their tools are absent above. */
  unavailableSources: UnavailableToolSource[];
}
