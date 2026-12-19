import { fetchDitto, getInferenceBase } from "@heyditto/console-core";
import type {
  ContextCompaction,
  SpeculativeCompaction,
  EndpointAccessLevel,
  EndpointAccessMember,
  EndpointAccessPolicy,
  EndpointAccessResponse,
  EndpointHealth,
  EndpointProviderStat,
  EndpointWebhook,
  FailoverReturn,
  ReasoningCeiling,
  EndpointAgentScope,
  EndpointAgentScopeInput,
  InferenceEndpoint,
  InferenceEndpointInput,
  InferenceEndpointsResponse,
  InferenceKey,
  InferenceKeyInput,
  InferenceModelSeen,
  ImpalaCostReport,
  InferenceSavings,
  InferenceSavingsLine,
  SessionLongevity,
  InferenceSession,
  EndpointConnections,
  EndpointToolCatalog,
  InferenceTool,
  InferenceTracesResponse,
  KeyExpiry,
  RequiredConnection,
  UnavailableToolSource,
  RoutingMode,
  SpendPeriod,
  StreamGranularity,
} from "./types";

type StandardEstimate = NonNullable<ImpalaCostReport["standardEstimate"]>;

/** A partial optional report must not replace the compatible legacy panel. */
function normalizeImpalaEstimate(raw: unknown): StandardEstimate | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.billingStartsAt !== "string" ||
    !Number.isFinite(Date.parse(r.billingStartsAt)) ||
    typeof r.billingTimezone !== "string" ||
    typeof r.sourceUrl !== "string" ||
    !r.sourceUrl.startsWith("https://")
  )
    return undefined;
  for (const key of [
    "waivedCalls",
    "billableCalls",
    "billableUsageCalls",
    "inputPerMillion",
    "cachedInputPerMillion",
    "outputPerMillion",
  ]) {
    if (typeof r[key] !== "number" || !Number.isFinite(r[key]) || r[key] < 0) return undefined;
  }
  for (const key of ["estimatedCostUsd", "estimatedSavingsUsd"]) {
    if (r[key] != null && (typeof r[key] !== "number" || !Number.isFinite(r[key])))
      return undefined;
  }
  // Expense cannot be negative; savings may be when Impala costs more.
  if (typeof r.estimatedCostUsd === "number" && r.estimatedCostUsd < 0) return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: r.billingTimezone }).format(
      new Date(r.billingStartsAt),
    );
  } catch {
    return undefined;
  }
  return {
    ...r,
    estimatedCostUsd: r.estimatedCostUsd ?? null,
    estimatedSavingsUsd: r.estimatedSavingsUsd ?? null,
  } as StandardEstimate;
}

const enc = encodeURIComponent;

export const INFERENCE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const INFERENCE_MAX_MEMORY_DEPTH = 25;
export const INFERENCE_MAX_TOOL_ROUNDS = 32;
export const INFERENCE_DEFAULT_MODEL = "openai/gpt-5.6-luna";
export const INFERENCE_MAX_ALIASES = 32;
export const INFERENCE_UNLIMITED = -1;

export const SPEND_PERIODS: SpendPeriod[] = ["daily", "weekly", "monthly", "yearly", "never"];
export const ROUTING_MODES: RoutingMode[] = ["cheap", "fast", "balanced"];
export const CONTEXT_COMPACTIONS: ContextCompaction[] = ["off", "light", "balanced", "aggressive"];
export const SPECULATIVE_COMPACTIONS: SpeculativeCompaction[] = ["off", "snapshot", "auto"];

export function contextCompactionLabel(level: ContextCompaction | string) {
  switch (level) {
    case "off":
      return "Off · send the transcript verbatim";
    case "light":
      return "Light · digest very large old tool results";
    case "aggressive":
      return "Aggressive · digest small old tool results too";
    case "balanced":
      return "Balanced · recommended";
    default:
      return level || "Unknown";
  }
}

export function speculativeCompactionLabel(mode: SpeculativeCompaction | string) {
  switch (mode) {
    case "off":
      return "Off · never compact idle sessions";
    case "snapshot":
      return "Snapshot · summarise while warm, serve the harness's compaction from it";
    case "auto":
      return "Auto · also compact a cold return so it never pays the cold write";
    default:
      // Echo an unrecognized value (a newer backend mode, malformed data)
      // rather than mislabeling it as one specific known mode.
      return mode;
  }
}

/**
 * The request archetypes an endpoint may pin to a model (`kindRoutes`), in
 * display order — the backend's `inference.RoutableKinds`. A PATCH naming any
 * other kind is rejected, so this is also the list a route editor may write.
 */
export const ROUTABLE_REQUEST_KINDS = [
  "chat",
  "tool_round",
  "aside",
  "compaction",
  "structured_output",
  "probe",
] as const;

export type RoutableRequestKind = (typeof ROUTABLE_REQUEST_KINDS)[number];

export function isRoutableRequestKind(kind: string): kind is RoutableRequestKind {
  return (ROUTABLE_REQUEST_KINDS as readonly string[]).includes(kind);
}

/**
 * Older gateways labelled Claude Code's title and permission-classifier
 * prompts by their wording. Recorded traffic still carries these; new requests
 * of the same shape classify as `aside`, so that is where their route lives.
 */
const LEGACY_REQUEST_KINDS: Record<string, RoutableRequestKind> = {
  title: "aside",
  auto_review: "aside",
};

/** The `subagentRoutes` key that matches a sub-agent asking for any model no other rule names. */
export const SUBAGENT_ROUTE_ANY = "*";

/** The routable archetype a recorded kind is served as today, if any. */
export function routableKindFor(kind: string): RoutableRequestKind | undefined {
  return isRoutableRequestKind(kind) ? kind : LEGACY_REQUEST_KINDS[kind];
}

export function requestKindLabel(kind: string) {
  switch (kind) {
    case "chat":
      return "Chat turns";
    case "tool_round":
      return "Tool rounds";
    case "aside":
      return "Asides";
    case "compaction":
      return "Compactions";
    case "structured_output":
      return "Structured output";
    case "probe":
      return "Probes";
    case "title":
      return "Titles (older label)";
    case "auto_review":
      return "Permission checks (older label)";
    default:
      return kind;
  }
}

export function requestKindDescription(kind: string) {
  switch (kind) {
    case "chat":
      return "Your own turns.";
    case "tool_round":
      return "Tool results the harness feeds back mid-turn.";
    case "aside":
      return "Housekeeping prompts the harness sends under a smaller model: thread titles, permission classifiers, topic checks.";
    case "compaction":
      return "The harness summarising the conversation to free its context window.";
    case "structured_output":
      return "Requests that demand a JSON or forced-tool answer.";
    case "probe":
      return "Quota and connectivity checks (max_tokens ≤ 4).";
    case "title":
    case "auto_review":
      return "Recorded before this prompt was classified as an aside; new ones follow the aside route.";
    default:
      return "";
  }
}

export function routingModeLabel(mode: RoutingMode | string) {
  switch (mode) {
    case "fast":
      return "Fast · lowest time to first token";
    case "balanced":
      return "Balanced · price and latency";
    default:
      return "Cheap · lowest price per token";
  }
}

export function billingModeLabel(mode: string) {
  switch (mode) {
    case "byok":
      return "My own provider keys";
    case "both":
      return "Both — my keys first, Ditto covers the rest";
    default:
      return "Ditto credits · lowest-cost provider";
  }
}
/** The endpoint access levels, weakest first. */
export const ENDPOINT_ACCESS_LEVELS: EndpointAccessLevel[] = ["use", "mint", "manage"];

/** How an audience reads in the Access tab. */
export function audienceLabel(audience: string, kind: "use" | "mint" | "manage" = "use") {
  switch (audience) {
    case "selected":
      return "Only chosen people";
    case "managers":
      return "Owners and admins";
    default:
      return kind === "mint"
        ? "Anyone in the organization with an allowance"
        : "Everyone in the organization";
  }
}

/** Short form for a chip: "everyone" / "chosen people" / "owners & admins". */
export function audienceChipLabel(audience: string) {
  switch (audience) {
    case "selected":
      return "chosen people";
    case "managers":
      return "owners & admins";
    default:
      return "everyone";
  }
}

/** What one access level lets a person do, in the Access tab's words. */
export function accessLevelLabel(level: string) {
  switch (level) {
    case "manage":
      return "Manage — edit, keys, access";
    case "mint":
      return "Mint keys — use and create keys";
    case "use":
      return "Use — see it and spend through a key";
    default:
      return "No access";
  }
}

/** Short form for a row control: "Use" / "Mint keys" / "Manage". */
export function accessLevelShortLabel(level: string) {
  switch (level) {
    case "manage":
      return "Manage";
    case "mint":
      return "Mint keys";
    case "use":
      return "Use";
    default:
      return "No access";
  }
}

function normalizeAccessPolicy(raw: Partial<EndpointAccessPolicy>): EndpointAccessPolicy {
  return {
    mintKeys: raw.mintKeys ?? "members",
    useKeys: raw.useKeys ?? "members",
    manage: raw.manage ?? "managers",
    selected: raw.selected ?? 0,
  };
}

function normalizeAccessMember(raw: Partial<EndpointAccessMember>): EndpointAccessMember {
  return {
    memberUid: raw.memberUid ?? "",
    email: raw.email ?? "",
    name: raw.name ?? "",
    handle: raw.handle ?? "",
    role: raw.role ?? "",
    access: raw.access ?? "use",
    grantedByUid: raw.grantedByUid ?? "",
    createdAt: raw.createdAt ?? "",
    updatedAt: raw.updatedAt ?? "",
  };
}

function normalizeAccess(raw: Partial<EndpointAccessResponse>): EndpointAccessResponse {
  return {
    companyId: raw.companyId ?? "",
    policy: normalizeAccessPolicy(raw.policy ?? {}),
    members: (raw.members ?? []).map(normalizeAccessMember),
    access: raw.access ?? null,
    canManage: raw.canManage ?? false,
  };
}

export const STREAM_GRANULARITIES: StreamGranularity[] = ["final", "tool", "full"];
export const KEY_EXPIRIES: KeyExpiry[] = [
  "1h",
  "8h",
  "1d",
  "1w",
  "1mo",
  "3mo",
  "6mo",
  "1y",
  "never",
];

export function spendPeriodLabel(period: SpendPeriod | string) {
  switch (period) {
    case "daily":
      return "resets daily";
    case "weekly":
      return "resets weekly";
    case "monthly":
      return "resets monthly";
    case "yearly":
      return "resets yearly";
    default:
      return "lifetime";
  }
}

export function expiryLabel(expiry: KeyExpiry | string) {
  switch (expiry) {
    case "1h":
      return "1 hour";
    case "4h":
      return "4 hours";
    case "8h":
      return "8 hours";
    case "12h":
      return "12 hours";
    case "1d":
      return "1 day";
    case "1w":
      return "1 week";
    case "1mo":
      return "1 month";
    case "3mo":
      return "3 months";
    case "6mo":
      return "6 months";
    case "1y":
      return "1 year";
    default:
      return "Never";
  }
}

export function granularityLabel(granularity: StreamGranularity | string) {
  switch (granularity) {
    case "final":
      return "Final answer only";
    case "full":
      return "Full: arguments and results";
    default:
      return "Each tool call and result";
  }
}

export function harnessLabel(harness: string | undefined) {
  switch ((harness ?? "").trim()) {
    case "claude-code":
      return "Claude Code";
    case "codex":
      return "Codex";
    case "cursor":
      return "Cursor";
    case "hermes":
      return "Hermes";
    case "":
      return "Chat client";
    default:
      return harness ?? "";
  }
}

function normalizeTool(raw: Partial<InferenceTool>): InferenceTool {
  return {
    name: raw.name ?? "",
    title: raw.title ?? "",
    description: raw.description ?? "",
    kind: raw.kind ?? "",
    group: raw.group ?? "",
    // A backend that predates the field lists only usable tools, so an absent
    // value means enabled — not disabled.
    enabled: raw.enabled ?? true,
    requiresApproval: raw.requiresApproval ?? false,
    mcpServerId: raw.mcpServerId ?? "",
    tier: raw.tier ?? "",
    tierSource: raw.tierSource ?? "",
    appId: raw.appId || undefined,
    // Only the values the backend defines. Anything else is treated as "this
    // backend does not say", never guessed into a sharing claim.
    connection:
      raw.connection === "member" || raw.connection === "shared" || raw.connection === "none"
        ? raw.connection
        : undefined,
    connectionApp: raw.connectionApp || undefined,
  };
}

/**
 * Keeps only sources a reader can act on: one with no prefix names no missing
 * group and one with no name cannot be pointed at, so showing either would be
 * a warning about nothing identifiable.
 *
 * A backend that predates the field sends nothing, which means "no drops to
 * report" rather than "nothing was dropped" — an older server still loses the
 * tools silently, it just cannot say so.
 */
function normalizeUnavailableSources(
  raw: Partial<UnavailableToolSource>[] | undefined,
): UnavailableToolSource[] {
  return (raw ?? [])
    .map((source) => ({
      serverId: source.serverId ?? "",
      name: source.name ?? "",
      prefix: source.prefix ?? "",
      reason: source.reason ?? "",
      reconnectUrl: source.reconnectUrl ?? "",
      // Missing ownership is not evidence that the viewer can repair it.
      personal: source.personal ?? false,
    }))
    .filter((source) => source.prefix !== "" && source.name !== "");
}

export function normalizeEndpoint(raw: Partial<InferenceEndpoint>): InferenceEndpoint {
  return {
    id: raw.id ?? "",
    // A backend that predates the column serves no value; the server-side
    // default is on, so mirror that rather than reporting the sandbox off.
    codeMode: raw.codeMode ?? true,
    // A backend that predates the policy holds nothing back, and saying "park"
    // there would show an operator a guarantee the server is not making.
    toolApprovalMode: raw.toolApprovalMode ?? "off",
    autoApproveTools: raw.autoApproveTools ?? [],
    clientApprovals: raw.clientApprovals ?? false,
    requiredConnections: raw.requiredConnections ?? [],
    // Left undefined on purpose: absent means the backend cannot store it.
    optionalConnections: raw.optionalConnections,
    providerKeyIds: [...(raw.providerKeyIds ?? [])].sort(),
    companyId: raw.companyId ?? "",
    slug: raw.slug ?? "",
    name: raw.name ?? "",
    model: raw.model ?? "",
    kgId: raw.kgId ?? "",
    systemPrompt: raw.systemPrompt ?? "",
    streamGranularity: raw.streamGranularity ?? "tool",
    spendPeriod: raw.spendPeriod ?? "monthly",
    spendLimitTokens: raw.spendLimitTokens ?? null,
    spentTokens: raw.spentTokens ?? 0,
    tools: raw.tools ?? [],
    aliases: raw.aliases ?? {},
    modelRoutes: raw.modelRoutes ?? {},
    kindRoutes: raw.kindRoutes ?? {},
    subagentRoutes: raw.subagentRoutes ?? {},
    modelMode: raw.modelMode ?? "default",
    billingMode: raw.billingMode ?? "ditto",
    routingMode: raw.routingMode ?? "cheap",
    failover: raw.failover ?? { enabled: false, model: "", maxCostUsd: 0 },
    failoverPolicy: raw.failoverPolicy ?? {},
    failoverReturn: raw.failoverReturn ?? "session",
    // Older backends have no ceiling.
    reasoningCeiling: raw.reasoningCeiling ?? "",
    providerOptions: raw.providerOptions ?? {},
    privateUpstreamRoutingAllowed: raw.privateUpstreamRoutingAllowed === true,
    privateImpalaReviewAllowed: raw.privateImpalaReviewAllowed === true,
    // A backend that predates the column serves no value; the server-side
    // default for a new endpoint is balanced, so mirror that.
    contextCompaction: raw.contextCompaction ?? "balanced",
    // Server default for a new endpoint is snapshot (build+serve only; auto
    // adds the cold-return trigger and is an explicit opt-in). Mirror it for
    // older backends.
    speculativeCompaction: raw.speculativeCompaction ?? "snapshot",
    memoryDepth: raw.memoryDepth ?? 5,
    maxToolRounds: raw.maxToolRounds ?? 8,
    recallEnabled: raw.recallEnabled ?? true,
    recordEnabled: raw.recordEnabled ?? true,
    recordTrace: raw.recordTrace ?? false,
    recordAttachments: raw.recordAttachments ?? true,
    createdByUid: raw.createdByUid ?? "",
    serviceAccountId: raw.serviceAccountId ?? "",
    serviceAccountName: raw.serviceAccountName ?? "",
    status: raw.status ?? "active",
    activation: raw.activation ?? null,
    accessPolicy: raw.accessPolicy ? normalizeAccessPolicy(raw.accessPolicy) : null,
    access: raw.access ?? null,
    createdAt: raw.createdAt ?? "",
    updatedAt: raw.updatedAt ?? "",
    // Only archived endpoints carry it; a live one has no key at all.
    ...(raw.archivedAt ? { archivedAt: raw.archivedAt } : {}),
  };
}

export const FAILOVER_RETURNS: FailoverReturn[] = ["session", "cache-window", "boundary", "always"];

/** Ceilings from loosest to strictest, as the settings select offers them. */
export const REASONING_CEILINGS: ReasoningCeiling[] = ["xhigh", "high", "medium", "low"];

export function reasoningCeilingLabel(ceiling: ReasoningCeiling | "") {
  switch (ceiling) {
    case "xhigh":
      return "Extra high — no max";
    case "high":
      return "High";
    case "medium":
      return "Medium";
    case "low":
      return "Low";
    default:
      return "No ceiling — requests may use max";
  }
}

export function failoverReturnLabel(policy: FailoverReturn | string) {
  switch (policy) {
    case "cache-window":
      return "Return while the abandoned prompt cache is still warm";
    case "boundary":
      return "Return on a new session";
    case "always":
      return "Re-evaluate every turn (each switch is a cache miss)";
    default:
      return "Stay for the rest of the session";
  }
}

/** Every event an endpoint can subscribe to. */
export const ENDPOINT_WEBHOOK_EVENTS = [
  "endpoint.degraded",
  "endpoint.failover",
  "endpoint.recovered",
  "key.invalid",
  "probe.failed",
] as const;

/** True when the backend exposes routing modes (feature detection for older APIs). */
export function endpointHasRoutingModes(raw: Partial<InferenceEndpoint> | null | undefined) {
  return Boolean(raw && "routingMode" in raw && raw.routingMode);
}

/**
 * Stable JSON for comparing two endpoint values. Object key order and the
 * order of a `tools` selection are incidental, so both are sorted before the
 * comparison; every value the endpoint input carries is JSON data.
 */
function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).sort().join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJSON(v)}`)
      .sort()
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/**
 * The loaded value a drafted field must be compared against. Three fields are
 * normalized on the way out of the editor, so they are normalized here too;
 * otherwise saving an untouched endpoint would "change" them.
 */
function loadedEndpointValue(loaded: InferenceEndpoint, key: string): unknown {
  switch (key) {
    case "failover":
      return loaded.failover ?? { enabled: false, model: "", maxCostUsd: 0 };
    case "reasoningCeiling":
      return loaded.reasoningCeiling ?? "";
    // An endpoint with no name renders (and saves) as its slug.
    case "name":
      return loaded.name.trim() || loaded.slug;
    case "model":
      return loaded.model.trim();
    case "systemPrompt":
      return loaded.systemPrompt.trim();
    // 0 and null both mean "no limit"; the editor only ever drafts a number.
    case "spendLimitTokens":
      return loaded.spendLimitTokens ?? 0;
    default:
      return (loaded as unknown as Record<string, unknown>)[key];
  }
}

/**
 * Reduce a drafted endpoint to the fields that actually differ from the loaded
 * row, for `inferenceAPI.update`.
 *
 * PATCH `/api/v5/inference/endpoints/{id}` is a partial update: every field is
 * an optional pointer and a missing one keeps its stored value. So a console
 * save must send the controls the user changed and nothing else. Restating an
 * untouched field is a real write, and a restated value that came from a
 * client-side default (`normalizeEndpoint` fills `memoryDepth` 5, recall/record
 * on, for a backend that omits them) silently overwrites what is stored.
 *
 * ditto-assistant/backend#2629: the Configuration save posted all fifteen of
 * its fields on every click, so changing one setting on an endpoint whose owner
 * had deliberately turned recall, recording and traces off restored the
 * defaults and reset memory depth to 5.
 */
export function endpointUpdatePatch(
  loaded: InferenceEndpoint,
  draft: InferenceEndpointInput,
): InferenceEndpointInput {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(draft)) {
    if (value === undefined) continue;
    if (canonicalJSON(value) === canonicalJSON(loadedEndpointValue(loaded, key))) continue;
    patch[key] = value;
  }
  return patch as InferenceEndpointInput;
}

function normalizeKey(raw: Partial<InferenceKey>): InferenceKey {
  return {
    id: raw.id ?? "",
    sessionBound: raw.sessionBound === true,
    endpointId: raw.endpointId ?? "",
    companyId: raw.companyId ?? "",
    mintedByUid: raw.mintedByUid ?? "",
    serviceAccountId: raw.serviceAccountId ?? "",
    serviceAccountName: raw.serviceAccountName ?? "",
    name: raw.name ?? "",
    keyHint: raw.keyHint ?? "",
    key: raw.key,
    spendPeriod: raw.spendPeriod ?? "never",
    spendLimitTokens: raw.spendLimitTokens ?? null,
    spentTokens: raw.spentTokens ?? 0,
    createdAt: raw.createdAt ?? "",
    expiresAt: raw.expiresAt ?? null,
    lastUsedAt: raw.lastUsedAt ?? null,
    revokedAt: raw.revokedAt ?? null,
  };
}

export const inferenceAPI = {
  /** `companyId` lists an organization's endpoints; empty lists the caller's own. */
  async list(companyId = ""): Promise<InferenceEndpointsResponse> {
    const path = companyId
      ? `/api/v5/inference/endpoints?company=${enc(companyId)}`
      : "/api/v5/inference/endpoints";
    const res = await fetchDitto<Partial<InferenceEndpointsResponse>>(path);
    return {
      baseUrl: res.baseUrl ?? `${getInferenceBase()}/v1`,
      endpoints: (res.endpoints ?? []).map(normalizeEndpoint),
      limit: res.limit ?? INFERENCE_UNLIMITED,
      used: res.used ?? 0,
    };
  },
  async create(input: InferenceEndpointInput = {}) {
    return normalizeEndpoint(
      await fetchDitto<Partial<InferenceEndpoint>>("/api/v5/inference/endpoints", {
        method: "POST",
        body: input,
      }),
    );
  },
  /**
   * `surface` names where the edit came from. The backend records it on the
   * prompt-revision audit entry this PATCH may append, and without it a person
   * editing in the console is logged as `api` — the one distinction that log
   * exists to draw. It is a hint, not a credential: the actor uid comes from
   * the verified session.
   */
  async update(
    id: string,
    input: InferenceEndpointInput,
    options?: { surface?: "console" | "cli" },
  ) {
    return normalizeEndpoint(
      await fetchDitto<Partial<InferenceEndpoint>>(`/api/v5/inference/endpoints/${enc(id)}`, {
        method: "PATCH",
        body: input,
        headers: options?.surface ? { "X-Ditto-Surface": options.surface } : undefined,
      }),
    );
  },
  /**
   * Archives the endpoint: it stops serving and its keys stop authenticating,
   * but threads, traces, usage and keys are kept and `unarchive` brings it back.
   * The wire call is still DELETE.
   */
  remove(id: string) {
    return fetchDitto<void>(`/api/v5/inference/endpoints/${enc(id)}`, { method: "DELETE" });
  },
  /**
   * Archived endpoints: the caller's own, or with `companyId` that
   * organization's ones the caller can manage. `limit`/`used` are still the
   * live slot numbers.
   */
  async listArchived(companyId = ""): Promise<InferenceEndpointsResponse> {
    const path = companyId
      ? `/api/v5/inference/endpoints?archived=true&company=${enc(companyId)}`
      : "/api/v5/inference/endpoints?archived=true";
    const res = await fetchDitto<Partial<InferenceEndpointsResponse>>(path);
    return {
      baseUrl: res.baseUrl ?? `${getInferenceBase()}/v1`,
      endpoints: (res.endpoints ?? []).map(normalizeEndpoint),
      limit: res.limit ?? INFERENCE_UNLIMITED,
      used: res.used ?? 0,
    };
  },
  /**
   * Restores an archived endpoint with the keys it had. 409
   * `endpoint_slug_taken` when a live endpoint took its slug meanwhile; 402
   * when no endpoint slot is free.
   */
  async unarchive(id: string) {
    return normalizeEndpoint(
      await fetchDitto<Partial<InferenceEndpoint>>(
        `/api/v5/inference/endpoints/${enc(id)}/unarchive`,
        { method: "POST" },
      ),
    );
  },
  /** The health of everything this endpoint routes to, ladder rungs included. */
  async health(endpointId: string): Promise<EndpointHealth> {
    const res = await fetchDitto<Partial<EndpointHealth>>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/status`,
    );
    return {
      checkedAt: res.checkedAt ?? "",
      model: res.model ?? "",
      failoverReturn: res.failoverReturn ?? "session",
      degraded: res.degraded ?? false,
      providers: res.providers ?? [],
      probes: res.probes ?? [],
    };
  },
  async webhooks(endpointId: string): Promise<EndpointWebhook[]> {
    const res = await fetchDitto<{ webhooks?: EndpointWebhook[] }>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/webhooks`,
    );
    return res.webhooks ?? [];
  },
  /** Subscribes a URL. The signing secret is in this response and nowhere else. */
  addWebhook(endpointId: string, body: { url: string; events?: string[]; description?: string }) {
    return fetchDitto<EndpointWebhook>(`/api/v5/inference/endpoints/${enc(endpointId)}/webhooks`, {
      method: "POST",
      body,
    });
  },
  removeWebhook(endpointId: string, webhookId: string) {
    return fetchDitto<void>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/webhooks/${enc(webhookId)}`,
      { method: "DELETE" },
    );
  },
  agents(id: string): Promise<EndpointAgentScope> {
    return fetchDitto<EndpointAgentScope>(`/api/v5/inference/endpoints/${enc(id)}/agents`);
  },
  setAgents(id: string, input: EndpointAgentScopeInput): Promise<EndpointAgentScope> {
    return fetchDitto<EndpointAgentScope>(`/api/v5/inference/endpoints/${enc(id)}/agents`, {
      method: "PUT",
      body: input,
    });
  },
  async keys(endpointId: string): Promise<InferenceKey[]> {
    const res = await fetchDitto<{ keys?: Partial<InferenceKey>[] }>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/keys`,
    );
    return (res.keys ?? []).map(normalizeKey);
  },
  async createKey(endpointId: string, input: InferenceKeyInput) {
    return normalizeKey(
      await fetchDitto<Partial<InferenceKey>>(
        `/api/v5/inference/endpoints/${enc(endpointId)}/keys`,
        {
          method: "POST",
          body: input,
        },
      ),
    );
  },
  revokeKey(endpointId: string, keyId: string) {
    return fetchDitto<void>(`/api/v5/inference/endpoints/${enc(endpointId)}/keys/${enc(keyId)}`, {
      method: "DELETE",
    });
  },
  /** Who may use, mint on and manage an org endpoint, plus the people named on it. */
  async access(endpointId: string): Promise<EndpointAccessResponse> {
    return normalizeAccess(
      await fetchDitto<Partial<EndpointAccessResponse>>(
        `/api/v5/inference/endpoints/${enc(endpointId)}/access`,
      ),
    );
  },
  /** Set one or more audiences; omitted fields keep their current value. */
  async setAccessPolicy(
    endpointId: string,
    input: { useKeys?: string; mintKeys?: string; manage?: string },
  ): Promise<EndpointAccessResponse> {
    return normalizeAccess(
      await fetchDitto<Partial<EndpointAccessResponse>>(
        `/api/v5/inference/endpoints/${enc(endpointId)}/access`,
        { method: "PUT", body: input },
      ),
    );
  },
  /** Name one person (uid, @handle or email — they must already be a member). */
  async grantAccess(
    endpointId: string,
    input: { uid?: string; handle?: string; email?: string; access: EndpointAccessLevel },
  ): Promise<EndpointAccessResponse> {
    return normalizeAccess(
      await fetchDitto<Partial<EndpointAccessResponse>>(
        `/api/v5/inference/endpoints/${enc(endpointId)}/access/members`,
        { method: "POST", body: input },
      ),
    );
  },
  async revokeAccess(endpointId: string, memberUid: string): Promise<EndpointAccessResponse> {
    return normalizeAccess(
      await fetchDitto<Partial<EndpointAccessResponse>>(
        `/api/v5/inference/endpoints/${enc(endpointId)}/access/members/${enc(memberUid)}`,
        { method: "DELETE" },
      ),
    );
  },
  /**
   * One endpoint's catalog, resolved from the ENDPOINT rather than the caller.
   *
   * `tools()` below opens the signed-in user's connected servers, which is the
   * right answer for "what can I put on an endpoint" and the wrong subject for
   * an organization's: that endpoint executes as its own user and reaches the
   * organization's connections. A manager configuring one was being shown a
   * catalog describing their own account.
   */
  async endpointTools(endpointId: string): Promise<EndpointToolCatalog> {
    const res = await fetchDitto<{
      tools?: Partial<InferenceTool>[];
      selected?: string[];
      toolApprovalMode?: string;
      autoApproveTools?: string[];
      unavailableSources?: Partial<UnavailableToolSource>[];
    }>(`/api/v5/inference/endpoints/${enc(endpointId)}/tools`);
    return {
      tools: (res.tools ?? []).map(normalizeTool),
      selected: res.selected ?? [],
      toolApprovalMode: res.toolApprovalMode ?? "off",
      autoApproveTools: res.autoApproveTools ?? [],
      unavailableSources: normalizeUnavailableSources(res.unavailableSources),
    };
  },

  /** The endpoint's required apps and whether the signed-in person has each one. */
  async connections(endpointId: string): Promise<EndpointConnections> {
    const res = await fetchDitto<{
      connections?: Partial<RequiredConnection>[];
      known?: boolean;
    }>(`/api/v5/inference/endpoints/${enc(endpointId)}/connections`);
    return {
      connections: (res.connections ?? []).map((raw) => ({
        app: raw.app ?? "",
        name: raw.name || raw.app || "",
        connectUrl: raw.connectUrl ?? "",
        connected: raw.connected ?? false,
        required: raw.required ?? true,
      })),
      // A backend that predates the field never reports unknown.
      known: res.known ?? true,
    };
  },

  async tools(): Promise<InferenceTool[]> {
    const res = await fetchDitto<{ tools?: Partial<InferenceTool>[] }>("/api/v5/inference/tools");
    return (res.tools ?? []).map(normalizeTool).filter((t) => t.name.trim() !== "");
  },
  async sessions(endpointId: string): Promise<InferenceSession[]> {
    const res = await fetchDitto<{ sessions?: Partial<InferenceSession>[] }>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/sessions`,
    );
    return (res.sessions ?? []).map(
      (raw): InferenceSession => ({
        ...(raw as InferenceSession),
        principalUid: raw.principalUid ?? "",
        principalKind: raw.principalKind ?? "user",
        principalName: raw.principalName ?? "",
      }),
    );
  },
  async traces(sessionId: string): Promise<InferenceTracesResponse> {
    const res = await fetchDitto<Partial<InferenceTracesResponse>>(
      `/api/v5/inference/sessions/${enc(sessionId)}/traces`,
    );
    return {
      session: res.session as InferenceSession,
      traces: res.traces ?? [],
      systemPromptUrl: res.systemPromptUrl,
    };
  },
  traceDownload(traceId: string) {
    return fetchDitto<{ url: string; expiresIn: number }>(
      `/api/v5/inference/traces/${enc(traceId)}/download`,
    );
  },
  traceContent(traceId: string) {
    return fetchDitto<{ trace: unknown; systemPrompt: string }>(
      `/api/v5/inference/traces/${enc(traceId)}/content`,
    );
  },
  /** Re-home an endpoint (and its keys) into an organization, or back to personal with "". */
  async move(id: string, companyId: string) {
    return normalizeEndpoint(
      await fetchDitto<Partial<InferenceEndpoint>>(`/api/v5/inference/endpoints/${enc(id)}/move`, {
        method: "POST",
        body: { companyId: companyId || null },
      }),
    );
  },
  /** Per-provider telemetry rollups for one endpoint over the last `hours`. */
  async stats(endpointId: string, hours = 24): Promise<EndpointProviderStat[]> {
    const res = await fetchDitto<{ rows?: Partial<EndpointProviderStat>[] }>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/stats?hours=${hours}`,
    );
    return (res.rows ?? []).map((r) => ({
      provider: r.provider ?? "",
      providerModel: r.providerModel ?? "",
      calls: r.calls ?? 0,
      errors: r.errors ?? 0,
      p50TtftMs: r.p50TtftMs ?? 0,
      p95TtftMs: r.p95TtftMs ?? 0,
      p50TokensPerS: r.p50TokensPerS ?? 0,
      avgCostMillicentsPer1k: r.avgCostMillicentsPer1k ?? 0,
      promptTokens: r.promptTokens ?? 0,
      completionTokens: r.completionTokens ?? 0,
      costMillicents: r.costMillicents ?? 0,
      cachedTokens: r.cachedTokens ?? 0,
      // Coverage counts default to 0, which correctly reads as "no call in this
      // window reported a cache figure" — i.e. unknown. Callers must check the
      // coverage before showing a hit rate rather than dividing by `calls`.
      cachedTokensCalls: r.cachedTokensCalls ?? 0,
      cachedTokensPromptTokens: r.cachedTokensPromptTokens ?? 0,
      costCalls: r.costCalls ?? 0,
      durationSamples: r.durationSamples ?? 0,
      p50DurationMs: r.p50DurationMs ?? 0,
      p95DurationMs: r.p95DurationMs ?? 0,
      // Absent means the endpoint recorded no turn for this pair in the
      // window: leave it absent rather than manufacturing a block of zeros.
      ...(r.costBreakdown ? { costBreakdown: r.costBreakdown } : {}),
      ...(r.attempts ? { attempts: r.attempts } : {}),
      ...(r.impalaCosts
        ? {
            impalaCosts: {
              ...r.impalaCosts,
              standardEstimate: normalizeImpalaEstimate(r.impalaCosts.standardEstimate),
              reportedCostUsd: r.impalaCosts.reportedCostUsd ?? null,
              reportedSavingsUsd: r.impalaCosts.reportedSavingsUsd ?? null,
              openRouterUsd: r.impalaCosts.openRouterUsd ?? null,
              tierSelectionAvailable: r.impalaCosts.tierSelectionAvailable ?? false,
            },
          }
        : {}),
    }));
  },
  /** Savings by strategy over the trailing `days` window (1–365, default 30). */
  async savings(endpointId: string, days = 30): Promise<InferenceSavings> {
    const res = await fetchDitto<Partial<InferenceSavings>>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/savings?days=${days}`,
    );
    const longevity: Partial<SessionLongevity> = res.sessionLongevity ?? {};
    return {
      windowDays: res.windowDays ?? days,
      trackedSince: res.trackedSince ?? null,
      requests: res.requests ?? 0,
      tokensSaved: res.tokensSaved ?? 0,
      usdSaved: res.usdSaved ?? 0,
      usdBilled: res.usdBilled ?? 0,
      actualRequests: res.actualRequests,
      estimatedRequests: res.estimatedRequests,
      unpricedRequests: res.unpricedRequests,
      actualUsd: res.actualUsd,
      estimatedUsd: res.estimatedUsd,
      savedShare: res.savedShare ?? 0,
      byStrategy: (res.byStrategy ?? []).map(
        (line: Partial<InferenceSavingsLine>): InferenceSavingsLine => ({
          strategy: line.strategy ?? "",
          requests: line.requests ?? 0,
          tokensSaved: line.tokensSaved ?? 0,
          usdSaved: line.usdSaved ?? 0,
        }),
      ),
      sessionLongevity: {
        reclaimedContextTokens: longevity.reclaimedContextTokens ?? 0,
        estimatedTurnsAdded: longevity.estimatedTurnsAdded ?? 0,
        tokensPerTurn: longevity.tokensPerTurn ?? 20_000,
        estTokensPerTurn: longevity.estTokensPerTurn ?? 20_000,
        observedTokensPerTurn: longevity.observedTokensPerTurn ?? 0,
        usingObserved: longevity.usingObserved ?? false,
        observedTurns: longevity.observedTurns ?? 0,
        observedSessions: longevity.observedSessions ?? 0,
        tracedTurns: longevity.tracedTurns ?? 0,
        percentLonger: longevity.percentLonger ?? 0,
      },
      cacheKeepalive: res.cacheKeepalive
        ? {
            episodes: res.cacheKeepalive.episodes ?? 0,
            resumed: res.cacheKeepalive.resumed ?? 0,
            rescued: res.cacheKeepalive.rescued ?? 0,
            replays: res.cacheKeepalive.replays ?? 0,
            gainUsd: res.cacheKeepalive.gainUsd ?? 0,
            replayUsd: res.cacheKeepalive.replayUsd ?? 0,
            netUsd: res.cacheKeepalive.netUsd ?? 0,
          }
        : null,
    };
  },
  async modelsSeen(endpointId: string): Promise<InferenceModelSeen[]> {
    const res = await fetchDitto<{ models?: Partial<InferenceModelSeen>[] }>(
      `/api/v5/inference/endpoints/${enc(endpointId)}/models-seen`,
    );
    return (res.models ?? []).map((m) => ({
      requested: m.requested ?? "",
      resolvedModel: m.resolvedModel ?? "",
      count: m.count ?? 0,
      lastSeenAt: m.lastSeenAt ?? "",
      kinds: m.kinds ?? {},
      subagentCount: m.subagentCount ?? 0,
      subagentKinds: m.subagentKinds ?? {},
      subagentRule: m.subagentRule ?? "",
      subagentModel: m.subagentModel ?? "",
    }));
  },
};

/** Client snippets for the endpoint's OpenAI-compatible URL. The CLI ones come first: they mint their own short-lived keys. */
export function endpointSnippets(baseUrl: string, slug: string) {
  return {
    cli: `# Claude Code or Codex through this endpoint — no key to copy, the CLI mints and revokes one per session
npx @heyditto/cli@latest claude --endpoint ${slug}
npx @heyditto/cli@latest codex --endpoint ${slug}`,
    ghSecret: `# Long-lived key for CI, set as a GitHub Actions secret without ever showing it
npx @heyditto/cli@latest endpoints keys create ${slug} --gh-secret DITTO_INFERENCE_KEY --repo owner/repo`,
    curl: `curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer $DITTO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${slug}","messages":[{"role":"user","content":"What should I remember?"}]}'`,
    python: `import os

from openai import OpenAI

client = OpenAI(base_url="${baseUrl}", api_key=os.environ["DITTO_API_KEY"])
reply = client.chat.completions.create(
    model="${slug}",
    messages=[{"role": "user", "content": "What should I remember?"}],
)`,
    claudeCode: `export ANTHROPIC_BASE_URL="${baseUrl.replace(/\/v1$/, "")}"
export ANTHROPIC_AUTH_TOKEN="$DITTO_API_KEY"
export ANTHROPIC_MODEL="${slug}"
claude`,
    codex: `# ~/.codex/config.toml
model = "${slug}"
model_provider = "ditto"

[model_providers.ditto]
name = "Ditto"
base_url = "${baseUrl}"
env_key = "DITTO_API_KEY"
wire_api = "responses"`,
  };
}
