import { fetchDitto } from "@heyditto/console-core";
import { normalizeEndpoint } from "./inference";
import type {
  AdminKey,
  AdminScopeCatalog,
  AppEndpoint,
  AppEndpointBilling,
  AppEndpointsResponse,
  AppClientType,
  AppResponse,
  AppSharesResponse,
  AppVisibility,
  ConsentProfile,
  CompanyGraph,
  CreatedAdminKey,
  GraphKey,
  GraphKeyThread,
  GraphShare,
  GraphTransferResponse,
  PendingGraphTransfer,
  IncomingGraphTransfer,
  MCPTool,
  MintedGraphKey,
  PublishRequest,
  TryoutLink,
} from "./types";

const enc = encodeURIComponent;

export function normalizeApp(raw: Partial<AppResponse>): AppResponse {
  return {
    appID: raw.appID ?? "",
    name: raw.name ?? "",
    slug: raw.slug ?? "",
    kind: raw.kind ?? "app",
    parentAppID: raw.parentAppID ?? "",
    enabled: raw.enabled ?? false,
    archived: raw.archived ?? false,
    createdAt: raw.createdAt ?? "",
    metadata: raw.metadata,
    consentRationale: raw.consentRationale,
    appSecret: raw.appSecret,
    access: raw.access,
  };
}

function normalizeAppShares(raw: Partial<AppSharesResponse>): AppSharesResponse {
  return {
    visibility: raw.visibility ?? "public",
    externalCount: raw.externalCount ?? 0,
    shares: (raw.shares ?? []).map((s) => ({
      createdAt: s.createdAt ?? "",
      subjectType: s.subjectType ?? "user",
      subjectId: s.subjectId ?? "",
      email: s.email ?? "",
      companyName: s.companyName ?? "",
      external: s.external ?? false,
    })),
  };
}

export function normalizeAppEndpoint(raw: Partial<AppEndpoint>): AppEndpoint {
  return {
    ...normalizeEndpoint(raw),
    appBilling: raw.appBilling === "sponsor" ? "sponsor" : "user",
  };
}

/**
 * OAuth scopes an app may request on Sign in with Ditto, in consent-screen
 * order. Mirrors the backend's advertised vocabulary; the rationale editor
 * offers exactly these.
 */
export const OAUTH_CONSENT_SCOPES = [
  "openid",
  "profile",
  "email",
  "memories:read",
  "memories:write",
  "memories:delete",
  "memories:publish",
  "mcp:read",
  "mcp:write",
  "offline_access",
  "credits:spend",
] as const;

export function consentScopeLabel(scope: string) {
  switch (scope) {
    case "openid":
      return "Confirm who the user is";
    case "profile":
      return "See the user's name and avatar";
    case "email":
      return "See the user's email address";
    case "memories:read":
      return "Read the user's memories";
    case "memories:write":
      return "Save and update memories";
    case "memories:delete":
      return "Delete memories";
    case "memories:publish":
      return "Publish memories";
    case "mcp:read":
      return "Read through MCP tools";
    case "mcp:write":
      return "Write through MCP tools";
    case "offline_access":
      return "Stay signed in (refresh tokens)";
    case "credits:spend":
      return "Spend the user's Ditto credits up to a daily limit";
    default:
      return scope;
  }
}

/** Backend graph ID for a frontend space, including nested spaces. */
type SpaceLocation = {
  kgID: string;
  name: string;
  isMain: boolean;
  companyID?: string;
  companyName?: string;
  canWrite: boolean;
};

/** Spaces and developer apps share the backend `apps` table. */
export const graphAPI = {
  async readableLocations(): Promise<SpaceLocation[]> {
    const res = await fetchDitto<{ knowledgeGraphs: SpaceLocation[] }>("/api/v5/knowledge-graphs");
    return res.knowledgeGraphs;
  },
  async writableLocations(): Promise<SpaceLocation[]> {
    return (await graphAPI.readableLocations()).filter((space) => space.canWrite);
  },
  /** Graphs and apps created by the caller that they still manage, including company-owned resources. */
  async listMine(): Promise<AppResponse[]> {
    const res = await fetchDitto<{ graphs?: Partial<AppResponse>[] }>("/api/v5/graphs");
    return (res.graphs ?? []).map(normalizeApp);
  },
  /** Only personally owned resources, not company ownership or a shared-access grant. */
  async listMovable(): Promise<AppResponse[]> {
    const graphs = (await graphAPI.listMine()).filter((graph) => !graph.archived);
    const ownership = await Promise.all(
      graphs.map(async (graph) => ({
        graph,
        shares: await graphAPI.shares(graph.appID),
      })),
    );
    return ownership
      .filter(
        ({ shares }) =>
          !shares.some((share) => share.subjectType === "company" && share.role === "owner"),
      )
      .map(({ graph }) => graph);
  },
  /** Graphs the company owns or has been shared. */
  async listForCompany(companyId: string): Promise<CompanyGraph[]> {
    const res = await fetchDitto<{ graphs?: Partial<CompanyGraph>[] }>(
      `/api/v5/companies/${enc(companyId)}/graphs`,
    );
    return (res.graphs ?? []).map((g) => ({
      appID: g.appID ?? "",
      kgID: g.kgID ?? "",
      name: g.name ?? "",
      kind: g.kind ?? "graph",
      role: g.role ?? "",
      slug: g.slug ?? "",
      path: g.path ?? "",
      parentGroupId: g.parentGroupId ?? "",
      isMain: g.isMain ?? false,
    }));
  },
  async create(input: {
    name: string;
    companyId?: string;
    parentAppID?: string;
    parentGroupId?: string;
  }) {
    return normalizeApp(
      await fetchDitto<Partial<AppResponse>>("/api/v5/graphs", { method: "POST", body: input }),
    );
  },
  provisionCompanyMain(companyId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/provision-graph`, {
      method: "POST",
      body: {},
    });
  },
  renameSlug(appId: string, slug: string) {
    return fetchDitto<{ appID: string; slug: string }>(`/api/v5/admin/apps/${enc(appId)}/slug`, {
      method: "PATCH",
      body: { slug },
    });
  },
  async update(
    appId: string,
    updates: Partial<{
      name: string;
      enabled: boolean;
      archived: boolean;
      description: string;
      landingURL: string;
      appURL: string;
      xURL: string;
      youtubeURL: string;
      instagramURL: string;
      linkedinURL: string;
      consentRationale: Record<string, string>;
      visibility: AppVisibility;
      clientType: AppClientType;
      trusted: boolean;
    }>,
  ) {
    return normalizeApp(
      await fetchDitto<Partial<AppResponse>>(`/api/v5/admin/apps/${enc(appId)}`, {
        method: "PATCH",
        body: updates,
      }),
    );
  },
  remove(appId: string) {
    return fetchDitto<{ ok?: boolean }>(`/api/v5/admin/apps/${enc(appId)}`, { method: "DELETE" });
  },
  async promoteToApp(appId: string, companyId: string) {
    return normalizeApp(
      await fetchDitto<Partial<AppResponse>>(`/api/v5/graphs/${enc(appId)}/promote`, {
        method: "POST",
        body: { companyId },
      }),
    );
  },

  // ----- keys scoped to one graph -----
  async keys(appId: string): Promise<GraphKey[]> {
    const res = await fetchDitto<{ keys?: Partial<GraphKey>[] }>(
      `/api/v5/admin/apps/${enc(appId)}/graph-keys`,
    );
    return (res.keys ?? []).map((k) => ({
      keyID: k.keyID ?? 0,
      name: k.name ?? "",
      tools: k.tools ?? [],
      createdAt: k.createdAt ?? "",
    }));
  },
  mintKey(appId: string, input: { name?: string; tools?: string[] }) {
    return fetchDitto<MintedGraphKey>(`/api/v5/admin/apps/${enc(appId)}/graph-key`, {
      method: "POST",
      body: input,
    });
  },
  revokeKey(appId: string, keyId: number) {
    return fetchDitto<{ ok?: boolean }>(`/api/v5/admin/apps/${enc(appId)}/graph-keys/${keyId}`, {
      method: "DELETE",
    });
  },
  updateKeyTools(keyId: number, tools: string[]) {
    return fetchDitto<{ keyID: number; tools: string[] | null }>(
      `/api/v5/admin/keys/${keyId}/tools`,
      {
        method: "PATCH",
        body: { tools },
      },
    );
  },
  async keyThreads(appId: string, keyId: number): Promise<GraphKeyThread[]> {
    const res = await fetchDitto<{ threads?: GraphKeyThread[] }>(
      `/api/v5/admin/apps/${enc(appId)}/graph-keys/${keyId}/threads`,
    );
    return res.threads ?? [];
  },
  async setKeyThreads(appId: string, keyId: number, input: { read: string[]; write: string[] }) {
    const res = await fetchDitto<{ threads?: GraphKeyThread[] }>(
      `/api/v5/admin/apps/${enc(appId)}/graph-keys/${keyId}/threads`,
      { method: "PUT", body: input },
    );
    return res.threads ?? [];
  },
  async mcpTools(): Promise<MCPTool[]> {
    const res = await fetchDitto<{ tools?: Partial<MCPTool>[] }>("/api/v5/mcp/tools");
    return (res.tools ?? [])
      .map((t) => ({
        name: t.name ?? "",
        title: t.title ?? "",
        description: t.description ?? "",
        kind: t.kind ?? "",
        group: t.group ?? "",
        // A backend that predates the field lists only usable tools, so an
        // absent value means enabled — not disabled.
        enabled: t.enabled ?? true,
        requiresApproval: t.requiresApproval ?? false,
      }))
      .filter((t) => t.name.trim() !== "");
  },

  // ----- access (resource_acl) -----
  async shares(appId: string): Promise<GraphShare[]> {
    const res = await fetchDitto<{ shares?: Partial<GraphShare>[] }>(
      `/api/v5/graphs/${enc(appId)}/shares`,
    );
    return (res.shares ?? []).map((s) => ({
      id: s.id ?? "",
      resourceType: s.resourceType,
      resourceId: s.resourceId,
      subjectType: s.subjectType ?? "",
      subjectId: s.subjectId ?? "",
      role: s.role ?? "viewer",
      subjectEmail: s.subjectEmail ?? "",
      subjectUsername: s.subjectUsername ?? "",
      subjectName: s.subjectName ?? "",
    }));
  },
  share(
    appId: string,
    input: {
      companyId?: string;
      groupId?: string;
      userUid?: string;
      userEmail?: string;
      userUsername?: string;
      agentUid?: string;
      role: string;
    },
  ) {
    return fetchDitto<GraphShare>(`/api/v5/graphs/${enc(appId)}/shares`, {
      method: "POST",
      body: input,
    });
  },
  revokeShare(appId: string, shareId: string) {
    return fetchDitto<unknown>(`/api/v5/graphs/${enc(appId)}/shares/${enc(shareId)}`, {
      method: "DELETE",
    });
  },

  // ----- ownership transfer -----
  createTransfer(
    appId: string,
    body: { target?: string; targetCompanyId?: string; targetCompanySlug?: string },
  ) {
    return fetchDitto<GraphTransferResponse>(`/api/v5/admin/apps/${enc(appId)}/transfer`, {
      method: "POST",
      body,
    });
  },
  /** The space's pending transfer, or null when nothing is offered (200 with `transfer: null`). */
  async pendingTransfer(appId: string): Promise<PendingGraphTransfer | null> {
    const res = await fetchDitto<{ transfer?: Partial<PendingGraphTransfer> | null }>(
      `/api/v5/admin/apps/${enc(appId)}/transfer`,
    );
    const t = res.transfer;
    if (!t) return null;
    return {
      transferId: t.transferId ?? 0,
      appID: t.appID ?? appId,
      targetType: t.targetType ?? "user",
      targetUsername: t.targetUsername ?? "",
      targetEmail: t.targetEmail ?? "",
      companyName: t.companyName ?? "",
      companySlug: t.companySlug ?? "",
      createdAt: t.createdAt ?? "",
      expiresAt: t.expiresAt ?? "",
    };
  },
  cancelTransfer(appId: string) {
    return fetchDitto<{ ok?: boolean }>(`/api/v5/admin/apps/${enc(appId)}/transfer/cancel`, {
      method: "POST",
      body: {},
    });
  },
  async incomingTransfers(): Promise<IncomingGraphTransfer[]> {
    const res = await fetchDitto<{ transfers?: Partial<IncomingGraphTransfer>[] }>(
      "/api/v5/graph-transfers/incoming",
    );
    return (res.transfers ?? []).map((t) => ({
      transferId: t.transferId ?? 0,
      appID: t.appID ?? "",
      graphName: t.graphName ?? "",
      fromUsername: t.fromUsername ?? "",
      fromEmail: t.fromEmail ?? "",
      targetType: t.targetType ?? "user",
      companyName: t.companyName ?? "",
      createdAt: t.createdAt ?? "",
      expiresAt: t.expiresAt ?? "",
    }));
  },
  acceptTransfer(transferId: number) {
    return fetchDitto<{ ok?: boolean }>(`/api/v5/graph-transfers/${transferId}/accept`, {
      method: "POST",
      body: {},
    });
  },
  declineTransfer(transferId: number) {
    return fetchDitto<{ ok?: boolean }>(`/api/v5/graph-transfers/${transferId}/decline`, {
      method: "POST",
      body: {},
    });
  },
};

/** Developer apps: the distribution surface on top of a graph. */
export const appAPI = {
  async listForCompany(companyId: string): Promise<AppResponse[]> {
    const res = await fetchDitto<{ apps?: Partial<AppResponse>[] }>(
      `/api/v5/admin/apps?company=${enc(companyId)}`,
    );
    return (res.apps ?? []).map(normalizeApp);
  },
  async create(name: string, companyId: string) {
    return normalizeApp(
      await fetchDitto<Partial<AppResponse>>("/api/v5/admin/apps", {
        method: "POST",
        body: { name, companyId },
      }),
    );
  },
  update: graphAPI.update,
  remove: graphAPI.remove,
  rotateSecret(appId: string) {
    return fetchDitto<{ appSecret: string }>(`/api/v5/admin/apps/${enc(appId)}/rotate-secret`, {
      method: "POST",
      body: {},
    });
  },
  verifyCallbackOrigin(appId: string, origin: string) {
    return fetchDitto<Record<string, unknown>>(
      `/api/v5/admin/apps/${enc(appId)}/verify-callback-origin`,
      { method: "POST", body: { origin } },
    );
  },
  // ----- who may sign in -----
  async shares(appId: string): Promise<AppSharesResponse> {
    return normalizeAppShares(
      await fetchDitto<Partial<AppSharesResponse>>(`/api/v5/admin/apps/${enc(appId)}/shares`),
    );
  },
  /**
   * Shares the app with a person (email) or an organization (slug). Sharing
   * outside the owning organization is refused with
   * `app_share_external_unacknowledged` until `acknowledgeExternal` is set.
   */
  async share(
    appId: string,
    input: { email: string } | { companySlug: string },
    acknowledgeExternal = false,
  ): Promise<AppSharesResponse> {
    return normalizeAppShares(
      await fetchDitto<Partial<AppSharesResponse>>(`/api/v5/admin/apps/${enc(appId)}/shares`, {
        method: "POST",
        body: { ...input, acknowledgeExternal },
      }),
    );
  },
  revokeShare(appId: string, subjectType: string, subjectId: string) {
    return fetchDitto<void>(
      `/api/v5/admin/apps/${enc(appId)}/shares/${enc(subjectType)}/${enc(subjectId)}`,
      { method: "DELETE" },
    );
  },
  // ----- app-owned Router endpoints + branded consent -----
  async endpoints(appId: string): Promise<AppEndpointsResponse> {
    const res = await fetchDitto<Partial<AppEndpointsResponse>>(
      `/api/v5/admin/apps/${enc(appId)}/endpoints`,
    );
    return {
      endpoints: (res.endpoints ?? []).map(normalizeAppEndpoint),
      baseUrl: res.baseUrl ?? "",
      onBehalfOfHeader: res.onBehalfOfHeader ?? "X-Ditto-On-Behalf-Of",
    };
  },
  async attachEndpoint(appId: string, endpointId: string, billing: AppEndpointBilling) {
    return normalizeAppEndpoint(
      await fetchDitto<Partial<AppEndpoint>>(`/api/v5/admin/apps/${enc(appId)}/endpoints`, {
        method: "POST",
        body: { endpointId, billing },
      }),
    );
  },
  async setEndpointBilling(appId: string, endpointId: string, billing: AppEndpointBilling) {
    return normalizeAppEndpoint(
      await fetchDitto<Partial<AppEndpoint>>(
        `/api/v5/admin/apps/${enc(appId)}/endpoints/${enc(endpointId)}`,
        { method: "PATCH", body: { billing } },
      ),
    );
  },
  detachEndpoint(appId: string, endpointId: string) {
    return fetchDitto<void>(`/api/v5/admin/apps/${enc(appId)}/endpoints/${enc(endpointId)}`, {
      method: "DELETE",
    });
  },
  /** Public: exactly what a user sees on the consent screen for this app. */
  async consentProfile(appId: string): Promise<ConsentProfile> {
    const raw = await fetchDitto<Partial<ConsentProfile>>(`/api/v5/consent-profile/${enc(appId)}`);
    return {
      appID: raw.appID ?? appId,
      name: raw.name ?? "",
      iconUrl: raw.iconUrl ?? "",
      description: raw.description ?? "",
      landingURL: raw.landingURL ?? "",
      appURL: raw.appURL ?? "",
      ownerName: raw.ownerName ?? "",
      enabled: raw.enabled ?? false,
      rationale: raw.rationale ?? {},
      endpoints: raw.endpoints ?? [],
      callbackOrigins: raw.callbackOrigins ?? [],
    };
  },
  provisionForUser(appId: string, input: { email?: string; username?: string }) {
    return fetchDitto<Record<string, unknown>>(`/api/v5/admin/apps/${enc(appId)}/provision`, {
      method: "POST",
      body: input,
    });
  },

  // ----- listing / publishing -----
  async publishRequest(appId: string): Promise<PublishRequest> {
    const raw = await fetchDitto<Partial<PublishRequest>>(
      `/api/v5/admin/apps/${enc(appId)}/publish-request`,
    );
    return normalizePublishRequest(raw);
  },
  async submitPublishRequest(
    appId: string,
    input: { name: string; tagline?: string; description?: string; iconURL?: string },
  ) {
    return normalizePublishRequest(
      await fetchDitto<Partial<PublishRequest>>(
        `/api/v5/admin/apps/${enc(appId)}/publish-request`,
        {
          method: "POST",
          body: input,
        },
      ),
    );
  },
  uploadIcon(appId: string, contentType: string, dataBase64: string) {
    return fetchDitto<{ iconURL: string }>(`/api/v5/admin/apps/${enc(appId)}/icon`, {
      method: "POST",
      body: { contentType, dataBase64 },
    });
  },

  // ----- tryout link -----
  async tryoutLink(appId: string): Promise<TryoutLink> {
    const res = await fetchDitto<{ tryoutLink?: Partial<TryoutLink> }>(
      `/api/v5/admin/apps/${enc(appId)}/tryout-link`,
    );
    return normalizeTryoutLink(res.tryoutLink ?? {});
  },
  async putTryoutLink(
    appId: string,
    input: { enabled: boolean; requestedScopes: string[]; rotate?: boolean },
  ): Promise<TryoutLink> {
    const res = await fetchDitto<{ tryoutLink?: Partial<TryoutLink> }>(
      `/api/v5/admin/apps/${enc(appId)}/tryout-link`,
      { method: "PUT", body: input },
    );
    return normalizeTryoutLink(res.tryoutLink ?? {});
  },

  // ----- admin API keys (server-to-server) -----
  scopes() {
    return fetchDitto<AdminScopeCatalog>("/api/v5/admin/scopes");
  },
  async keys(appId: string): Promise<AdminKey[]> {
    const res = await fetchDitto<{ keys?: Partial<AdminKey>[] }>(
      `/api/v5/admin/apps/${enc(appId)}/keys`,
    );
    return (res.keys ?? []).map(normalizeAdminKey);
  },
  createKey(appId: string, input: { name: string; scopes: string[] }) {
    return fetchDitto<CreatedAdminKey>(`/api/v5/admin/apps/${enc(appId)}/keys`, {
      method: "POST",
      body: input,
    });
  },
  async updateKey(appId: string, keyId: number, updates: { name?: string; scopes?: string[] }) {
    return normalizeAdminKey(
      await fetchDitto<Partial<AdminKey>>(`/api/v5/admin/apps/${enc(appId)}/keys/${keyId}`, {
        method: "PATCH",
        body: updates,
      }),
    );
  },
  revokeKey(appId: string, keyId: number) {
    return fetchDitto<{ id: number; revoked: boolean }>(
      `/api/v5/admin/apps/${enc(appId)}/keys/${keyId}/revoke`,
      { method: "POST" },
    );
  },
};

function normalizePublishRequest(raw: Partial<PublishRequest>): PublishRequest {
  return {
    appId: raw.appId ?? "",
    name: raw.name ?? "",
    tagline: raw.tagline ?? "",
    description: raw.description ?? "",
    iconUrl: raw.iconUrl ?? "",
    status: raw.status ?? "",
    reviewNotes: raw.reviewNotes ?? "",
    requestedAt: raw.requestedAt ?? "",
    reviewedAt: raw.reviewedAt ?? null,
  };
}

function normalizeTryoutLink(raw: Partial<TryoutLink>): TryoutLink {
  return {
    appID: raw.appID ?? "",
    token: raw.token ?? "",
    acceptURL: raw.acceptURL ?? "",
    enabled: raw.enabled ?? false,
    requestedScopes: raw.requestedScopes ?? [],
    scopesLocked: raw.scopesLocked ?? false,
    createdAt: raw.createdAt ?? "",
    rotatedAt: raw.rotatedAt ?? null,
  };
}

function normalizeAdminKey(raw: Partial<AdminKey>): AdminKey {
  return {
    id: raw.id ?? 0,
    name: raw.name ?? "",
    scopes: raw.scopes ?? [],
    createdAt: raw.createdAt ?? "",
    lastUsedAt: raw.lastUsedAt ?? null,
    revokedAt: raw.revokedAt ?? null,
    revoked: raw.revoked ?? Boolean(raw.revokedAt),
  };
}

/** Consent scopes an app can pre-request on its tryout link. */
export const TRYOUT_SCOPES = [
  "memories:read:app",
  "memories:create:app",
  "memories:update:app",
  "memories:delete:app",
  "memories:archive:app",
  "memories:read:main",
  "memories:create:main",
  "memories:update:main",
  "memories:delete:main",
  "memories:archive:main",
  "memories:read:subscriptions",
  "profile:read:name",
  "profile:read:username",
] as const;

export function scopeLabel(scope: string) {
  switch (scope) {
    case "memories:read:main":
      return "Read the user's main memory";
    case "memories:create:main":
      return "Save new memories to the user's main memory";
    case "memories:update:main":
      return "Update the user's existing main memories";
    case "memories:delete:main":
      return "Delete the user's main memories";
    case "memories:archive:main":
      return "Archive the user's main memories";
    case "memories:read:app":
      return "Read its own app memory";
    case "memories:create:app":
      return "Save new memories to its app memory";
    case "memories:update:app":
      return "Update its app memories";
    case "memories:delete:app":
      return "Delete its app memories";
    case "memories:archive:app":
      return "Archive its app memories";
    case "memories:write:main":
      return "Write to the user's main memory";
    case "memories:write:app":
      return "Write to its own app memory";
    case "memories:read:subscriptions":
      return "Read the Spaces the user subscribes to";
    case "profile:read:name":
      return "Read the user's name";
    case "profile:read:username":
      return "Read the user's @handle";
    default:
      return scope;
  }
}

export function isMainScope(scope: string) {
  return scope.endsWith(":main");
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.readAsDataURL(file);
  });
}
