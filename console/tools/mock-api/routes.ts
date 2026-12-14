import {
  PRIVATE_ROUTING_OPTION,
  privateRoutingError,
  type PrivateUpstreamPolicy,
} from "../../packages/features/src/endpoints/settings/privateRouting";
import { type App, type Endpoint, type Json, type MockState } from "./fixtures";

/** Reasoning ceilings the backend accepts (DITTO-2789); "" is none. */
const REASONING_CEILINGS: string[] = ["low", "medium", "high", "xhigh"];

/** The backend accepts providerOptions only as a JSON object (not null or an array). */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The backend's normalization: trimmed, lower-cased; null when not accepted.
 * Absent and null are no ceiling; any other non-string is refused, as the
 * backend's typed field refuses it.
 */
function normalizeReasoningCeiling(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const ceiling = value.trim().toLowerCase();
  return ceiling === "" || REASONING_CEILINGS.includes(ceiling) ? ceiling : null;
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...extra,
    },
  });
}
function problem(status: number, detail: string) {
  return json({ detail }, status);
}
async function body<T = Json>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    return {} as T;
  }
}

// --- coding-agent prompt studio ---------------------------------------------
// The mock keeps a real hash chain rather than canned rows, because the panel's
// central claim is that the history verifies. A fixture that always answered
// "verified" would hide the one bug that matters most here.

import {
  appendPromptRevision,
  PROMPT_BASELINES,
  PROMPT_HARNESSES,
  type PromptHarness,
  type PromptRevision,
  promptPolicyOf,
  recordPromptChanges,
  verifyPromptChain,
} from "./promptChain";

import { developerOverview } from "./developer";
import { handleReview } from "./reviewRoutes";
import { reviewSpendRows } from "./worldInvariants";
import { reviewGitHubRepos } from "./review";
import { gmModels, openRouterModels } from "./models";
import { subagentRule } from "./subagents";
import type { OrgSpendControlChange } from "../../packages/api-client/src/billing";
import { mockBillingSpend, mockMemberSpendLimit, mockSpendLimits } from "./spend";
import { appCatalogNames, withConnection } from "./appCatalog";

// The signed-in person's own connected apps, for an endpoint's required
// connections. GitHub is connected and Jira is not, so both states render.
const MOCK_CONNECTED_APPS = ["github"];
const MOCK_APP_NAMES: Record<string, string> = {
  ...appCatalogNames,
  github: "GitHub",
  jira: "Jira",
  linear: "Linear",
};
const ACQUISITION_IDENTIFIER = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const ACQUISITION_ATTRIBUTION = /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,119}$/;
const ACQUISITION_PATTERNS: Record<string, RegExp> = {
  template: ACQUISITION_IDENTIFIER,
  intent: ACQUISITION_IDENTIFIER,
  audience: ACQUISITION_IDENTIFIER,
  landing: ACQUISITION_IDENTIFIER,
  utm_source: ACQUISITION_ATTRIBUTION,
  utm_medium: ACQUISITION_ATTRIBUTION,
  utm_campaign: ACQUISITION_ATTRIBUTION,
  utm_content: ACQUISITION_ATTRIBUTION,
  utm_term: ACQUISITION_ATTRIBUTION,
  referrer: /^[a-z0-9.-]{1,120}$/,
};
const ONBOARDING_ROLES = new Set([
  "developer",
  "founder",
  "product",
  "design",
  "marketing",
  "sales",
  "support",
  "operations",
  "finance",
  "research",
  "student",
  "creator",
  "other",
]);

export async function handleConsoleRequest(request: Request, state: MockState): Promise<Response> {
  const {
    user,
    accounts,
    companies,
    OMNI,
    members,
    people,
    pendingTransfers,
    pendingAgentTransfers,
    invites,
    domains,
    enterpriseAuth,
    inviteLinks,
    mcpConnections,
    toolApprovals,
    mcpRequests,
    apps,
    graphKeys,
    shares,
    keyThreads,
    adminKeys,
    publishRequests,
    tryoutLinks,
    incomingTransfers,
    myInvitations,
    joinOptions,
    endpoints,
    archivedEndpoints,
    endpointAccess,
    endpointKeys,
    promptRevisions,
    sessions,
    traces,
    modelsSeen,
    savings,
    endpointHealthByEndpoint,
    agentAccounts,
    serviceAccounts,
    chatAgents,
    connections,
    mcpKeys,
    mcpTools,
    appCatalogTools,
    providerCatalog,
    personalKeys,
    personalShares,
    companyKeys,
    companyKeyEvents,
    companyCredits,
    orgSpendPolicies,
    usageRows,
    providerStatsByEndpoint,
    entitlements,
    adminScopes,
    templates,
    onboardingJourneys,
    id,
    uuid,
    nowISO,
    next,
    seq,
  } = state;
  const company = (companyId: string) => companies.find((c) => c.id === companyId);
  const canManage = (companyId: string) => {
    const c = company(companyId);
    return Boolean(c && (c.role === "owner" || c.role === "admin" || c.kind === "personal"));
  };
  // --- endpoint access controls (org endpoints) ---
  const accessRank = (access: string) =>
    access === "manage" ? 3 : access === "mint" ? 2 : access === "use" ? 1 : 0;
  const grants = (endpoint: Endpoint) => (endpointAccess[endpoint.id] ??= []);
  const accessPolicyOf = (endpoint: Endpoint) =>
    endpoint.companyId
      ? {
          useKeys: "members",
          mintKeys: "members",
          manage: "managers",
          ...(endpoint.accessPolicy as Json | null),
          selected: grants(endpoint).length,
        }
      : null;
  /** What the signed-in mock user may do with one endpoint. */
  // The endpoint's owner, or a manager of its company — the server's
  // canSeeEndpointApprovals. An endpoint-level manage grant is not standing to
  // release a held call.
  const mayDecideForEndpoint = (endpoint: Endpoint) =>
    canManage(endpoint.companyId) || endpoint.createdByUid === user.userID;
  const endpointRights = (endpoint: Endpoint) => {
    const policy = accessPolicyOf(endpoint);
    if (!policy) return null;
    const role = company(endpoint.companyId)?.role ?? "";
    const grant = String(grants(endpoint).find((g) => g.memberUid === user.userID)?.access ?? "");
    const allows = (audience: unknown, level: number) => {
      if (!role) return false;
      if (role === "owner" || role === "admin") return true;
      if (audience === "members") return true;
      return accessRank(grant) >= level;
    };
    const rights = {
      use: allows(policy.useKeys, 1) || endpoint.createdByUid === user.userID,
      mint: allows(policy.mintKeys, 2),
      manage: allows(policy.manage, 3),
    };
    return {
      ...rights,
      level: rights.manage ? "manage" : rights.mint ? "mint" : rights.use ? "use" : "",
    };
  };
  const endpointView = (endpoint: Endpoint) => {
    const policy = accessPolicyOf(endpoint);
    return policy
      ? { ...endpoint, accessPolicy: policy, access: endpointRights(endpoint) }
      : endpoint;
  };
  const accessView = (endpoint: Endpoint) => ({
    companyId: endpoint.companyId,
    policy: accessPolicyOf(endpoint),
    members: grants(endpoint),
    access: endpointRights(endpoint),
    canManage: endpointRights(endpoint)?.manage ?? false,
  });
  /** Mirrors the backend's AppAccess; existing apps default to public/server. */
  const appAccess = (app: App) => {
    if (app.kind !== "app") return undefined;
    return {
      visibility: (app.visibility as string | undefined) ?? "public",
      clientType: (app.clientType as string | undefined) ?? "server",
      trusted: Boolean(app.trusted),
    };
  };
  const graphView = (app: App) => ({
    ...app,
    ownerCompanyId: undefined,
    shares: undefined,
    access: appAccess(app),
  });
  type MockAppShare = {
    subjectType: "user" | "company";
    subjectId: string;
    createdAt: string;
  };
  const isMember = (companyId: string, email: string) =>
    (members[companyId] ?? []).some((m) => m.email === email && m.status === "active");
  const appSharesView = (app: App) => {
    const shares = ((app.shares as MockAppShare[] | undefined) ?? []).map((s) => {
      const company =
        s.subjectType === "company" ? companies.find((c) => c.id === s.subjectId) : undefined;
      return {
        ...s,
        email: s.subjectType === "user" ? s.subjectId : "",
        companyName: company ? String(company.name || company.slug) : "",
        external:
          s.subjectType === "company"
            ? s.subjectId !== app.ownerCompanyId
            : !isMember(app.ownerCompanyId, s.subjectId),
      };
    });
    return {
      visibility: appAccess(app)?.visibility ?? "public",
      shares,
      externalCount: shares.filter((s) => s.external).length,
    };
  };
  /** Slug path like the backend's group tree: `ditto/translation`. */
  const graphPath = (app: App, seen = new Set<string>()): string => {
    const parent = app.parentAppID ? apps.find((p) => p.appID === app.parentAppID) : undefined;
    if (!parent || seen.has(parent.appID)) return app.slug;
    seen.add(parent.appID);
    return `${graphPath(parent, seen)}/${app.slug}`;
  };

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "");
  const method = request.method;
  const m = (pattern: RegExp) => path.match(pattern);
  let match: RegExpMatchArray | null;
  if (path === "/api/v5/developer/overview" && method === "GET") {
    const days = Number(url.searchParams.get("days") ?? 30);
    if (![1, 7, 30].includes(days)) return problem(400, "days must be 1, 7, or 30");
    const company = url.searchParams.get("company");
    return json(
      developerOverview(
        endpoints.filter((e) => !company || e.companyId === company),
        days,
      ),
    );
  }

  // --- session ---
  if (path === "/api/v5/auth/session") {
    if (method === "GET")
      return state.signedIn ? json({ ...user, accounts }) : problem(401, "unauthorized");
    if (method === "POST") {
      // Any bearer token signs the fixture user in; the simulator sends a stub.
      state.signedIn = true;
      return json(undefined, 204);
    }
    if (method === "DELETE") {
      const userID = url.searchParams.get("userID");
      if (userID) {
        const index = accounts.findIndex((a) => a.userID === userID);
        if (index >= 0) accounts.splice(index, 1);
        if (userID === user.userID) {
          const nextActive = accounts[0];
          if (nextActive) {
            Object.assign(user, {
              userID: nextActive.userID,
              email: nextActive.email,
              emailVerified: nextActive.emailVerified,
            });
            nextActive.active = true;
          } else state.signedIn = false;
        }
      } else state.signedIn = false;
      return json(undefined, 204);
    }
  }
  if (path === "/api/v5/auth/session/switch" && method === "POST") {
    const input = await body<{ userID: string }>(request);
    const target = accounts.find((a) => a.userID === input.userID);
    if (!target) return problem(404, "not signed in");
    for (const account of accounts) account.active = account.userID === target.userID;
    Object.assign(user, {
      userID: target.userID,
      email: target.email,
      emailVerified: target.emailVerified,
    });
    state.signedIn = true;
    return json(undefined, 204);
  }
  if (path === "/api/v5/auth/session/handoff" && method === "POST") {
    const input = await body<{ userID: string }>(request);
    if (!accounts.some((a) => a.userID === input.userID)) return problem(404, "not signed in");
    return json({
      userID: input.userID,
      customToken: `custom-${input.userID}`,
    });
  }
  // --- account Terms of Service (shared with the Ditto app) ---
  if (path === "/api/v2/terms-of-service" && method === "GET") return json(state.termsOfService);
  if (!state.signedIn) return problem(401, "unauthorized");
  if ((match = m(/^\/api\/v2\/users\/([^/]+)\/tos-status$/))) {
    // As the backend's CheckUserID: only the signed-in account's own status.
    let requested = "";
    try {
      requested = decodeURIComponent(match[1]!);
    } catch {
      // malformed: treated as someone else's
    }
    if (requested !== user.userID) return problem(401, "unauthorized");
    const accepted = state.termsAccepted[user.userID];
    return json(
      accepted
        ? {
            has_accepted: true,
            tos_version: accepted.version,
            accepted_at: accepted.at,
          }
        : { has_accepted: false },
    );
  }
  if (path === "/api/v2/terms-of-service/accept" && method === "POST") {
    const input = await body<{ userID?: string; ageAcknowledged?: boolean }>(request);
    if (input.userID !== user.userID) return problem(401, "unauthorized");
    if (!input.ageAcknowledged)
      return problem(
        400,
        "you must confirm that you are at least 18 years old to accept the terms of service",
      );
    state.termsAccepted[user.userID] = {
      version: state.termsOfService.version,
      at: state.nowISO(),
    };
    return json({ success: true });
  }
  if (path === "/api/v5/user-acknowledgements") {
    // The session's own rows, like the backend.
    const own = (state.acknowledgements[user.userID] ??= {});
    if (method === "GET") return json({ acknowledgements: Object.values(own) });
    if (method === "PUT") {
      const input = await body<{
        acknowledgementKey?: string;
        metadata?: Record<string, unknown>;
      }>(request);
      if (!input.acknowledgementKey) return problem(400, "acknowledgementKey is required");
      const at = state.nowISO();
      const row = {
        acknowledgementKey: input.acknowledgementKey,
        metadata: input.metadata ?? {},
        createdAt: own[input.acknowledgementKey]?.createdAt ?? at,
        updatedAt: at,
      };
      own[input.acknowledgementKey] = row;
      return json(row);
    }
  }
  if (path === "/api/v5/entitlements") return json(entitlements);

  // Ditto Review uses the same workspace boundaries as the live API.
  // The simulator's stand-in for installing Ditto Code on GitHub (the console's install button).
  if (path === "/__mock/github-install" && method === "POST") {
    // An install can come before the connection (on GitHub directly); Ditto
    // only sees it through a connection, so every answer below is gated on one.
    // A first install shows up a moment later; a change of repositories on an
    // existing installation adds the next repository GitHub would grant.
    // A retry before the first install is visible is that same install.
    if (!state.reviewGithubInstalled) state.reviewGithubVisibleAt = state.nowMs() + 1_500;
    else if (state.nowMs() >= state.reviewGithubVisibleAt) state.reviewGithubExtraRepos += 1;
    state.reviewGithubInstalled = true;
    return json({ installed: true });
  }
  if (path.includes("/github/") && path.startsWith("/api/v2/users/")) {
    // GitHub reports a new installation a moment after it is made: every
    // read in that window misses it, so parallel reads always agree.
    const visible =
      state.reviewGithubConnected &&
      state.reviewGithubInstalled &&
      state.nowMs() >= state.reviewGithubVisibleAt;
    const installationId = visible ? 51_203_377 : null;
    if (path.endsWith("/status"))
      return json(
        state.reviewGithubConnected
          ? {
              connected: true,
              reauthorizationRequired: false,
              connection: { githubLogin: "pat-lee", installationId },
            }
          : { connected: false },
      );
    if (path.endsWith("/auth-url")) {
      state.reviewGithubConnected = true;
      return json({
        url: "https://github.com/login/oauth/authorize",
        state: "sim-review-state",
      });
    }
    if (path.endsWith("/installation")) {
      if (!state.reviewGithubConnected) return problem(404, "GitHub not connected");
      return json(
        visible
          ? { installed: true, installationId, accountLogin: "pat-lee" }
          : { installed: false },
      );
    }
    if (path.endsWith("/repos"))
      return json({
        repos: visible
          ? [
              ...reviewGitHubRepos,
              ...Array.from({ length: state.reviewGithubExtraRepos }, (_, i) => ({
                id: 9_100 + i,
                fullName: `pat-lee/granted-${i + 1}`,
                private: true,
              })),
            ]
          : [],
      });
  }
  if (path.startsWith("/api/v5/review")) {
    return handleReview(request, url, path, method, state, {
      companies,
      canManage,
      endpoints,
      endpointView,
      user,
      uuid,
      nowISO,
      forward: (forwarded) => handleConsoleRequest(forwarded, state),
    });
  }

  // --- account onboarding profile (shared with the Ditto app) ---
  if (path === "/api/v5/onboarding/profile") {
    if (url.searchParams.get("company"))
      return problem(403, "onboarding profile is personal-workspace only");
    const profile = state.onboardingProfile;
    if (method === "GET") return json(profile);
    if (method === "PATCH") {
      const input = await body<{
        role?: string;
        roleDetail?: string;
        acquisition?: Record<string, unknown>;
        steps?: Record<string, unknown>;
        completed?: boolean;
        dismissed?: boolean;
      }>(request);
      if (input.role !== undefined && !ONBOARDING_ROLES.has(input.role))
        return problem(400, "unknown role");
      const acquisition: Record<string, string> = {};
      if (Object.keys(input.acquisition ?? {}).length > 10)
        return problem(400, "too many acquisition fields");
      for (const [key, value] of Object.entries(input.acquisition ?? {})) {
        // Mirrors pkg/onboarding.ValidateProfileAcquisition: one bad field rejects the PATCH.
        const pattern = ACQUISITION_PATTERNS[key];
        if (!pattern) return problem(400, `unknown acquisition field ${key}`);
        if (typeof value !== "string" || !pattern.test(value))
          return problem(400, `invalid acquisition ${key}`);
        acquisition[key] = value;
      }
      for (const [id, value] of Object.entries(input.steps ?? {})) {
        if (!/^[a-z0-9-]{1,40}$/.test(id)) return problem(400, `invalid step id ${id}`);
        if (value !== "completed" && value !== "skipped")
          return problem(400, `invalid step state for ${id}`);
      }
      const role = input.role ?? profile.role;
      if (input.roleDetail && (role !== "other" || [...input.roleDetail].length > 80))
        return problem(400, 'roleDetail is only accepted for role "other", up to 80 characters');
      if (Object.keys({ ...profile.steps, ...input.steps }).length > 20)
        return problem(400, "at most 20 steps");
      profile.exists = true;
      profile.startedAt ??= nowISO();
      if (input.role !== undefined) profile.role = input.role;
      if (input.roleDetail !== undefined) profile.roleDetail = input.roleDetail;
      // First touch wins: acquisition is only written while the profile has none.
      if (Object.keys(acquisition).length && !Object.keys(profile.acquisition).length)
        profile.acquisition = acquisition;
      Object.assign(profile.steps, input.steps ?? {});
      if (input.completed) profile.completedAt ??= nowISO();
      if (input.dismissed) profile.dismissedAt ??= nowISO();
      profile.revision += 1;
      return json(profile);
    }
  }

  // --- personal onboarding templates ---
  if (path === "/api/v5/templates" && method === "GET") return json({ templates });
  if (path === "/api/v5/onboarding/journeys" && method === "GET")
    return json({ journeys: [...onboardingJourneys].reverse() });
  if (path === "/api/v5/onboarding/journeys" && method === "POST") {
    const input = await body<{ templateId?: string }>(request);
    const template = templates.find((item) => item.id === input.templateId);
    if (!template) return problem(400, "unknown template");
    const key = request.headers.get("Idempotency-Key");
    const existing = key && onboardingJourneys.find((item) => item.idempotencyKey === key);
    if (existing) return json(existing);
    const journey = {
      id: uuid(),
      idempotencyKey: key ?? "",
      templateId: template.id,
      templateVersion: template.version,
      revision: 1,
      stage: "setting_up",
      dismissed: false,
      agentId: `agent-${next()}`,
      requirements: template.requirements.map((requirement) => ({
        ...requirement,
        status: "unresolved",
        accounts: [],
      })),
      createdAt: nowISO(),
      updatedAt: nowISO(),
    };
    onboardingJourneys.push(journey);
    return json(journey, 201);
  }

  // --- companies ---
  if (path === "/api/v5/companies" && method === "GET") return json({ companies });
  if (path === "/api/v5/companies" && method === "POST") {
    const input = await body<{
      name: string;
      slug?: string;
      description?: string;
    }>(request);
    if (!input.name?.trim()) return problem(400, "name is required");
    const slug = (input.slug || input.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (companies.some((c) => c.slug === slug)) return problem(409, `@${slug} is taken`);
    const created = {
      id: uuid(),
      slug,
      name: input.name.trim(),
      description: input.description ?? "",
      createdAt: nowISO(),
      kind: "company",
      mainKgID: `app_${slug}-main_uid-pat`,
      role: "owner",
    };
    companies.push(created);
    members[created.id] = [
      {
        id: id("m"),
        userUid: "uid-pat",
        email: user.email,
        name: "Pat Lee",
        handle: "pat",
        role: "owner",
        status: "active",
        createdAt: nowISO(),
      },
    ];
    apps.push({
      appID: `${slug}-main-${id("g")}`,
      name: created.name,
      slug,
      kind: "graph",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: nowISO(),
      ownerCompanyId: created.id,
    });
    return json(created);
  }
  if (path === "/api/v5/companies/search")
    return json({
      companies: companies.filter((c) => String(c.slug).includes(url.searchParams.get("q") ?? "")),
    });
  if (path === "/api/v5/users/search" && method === "GET") {
    // Global people search: prefix on @handle and name, exact email; each hit
    // flagged external relative to `company` (or to every org Pat is in).
    const q = (url.searchParams.get("q") ?? "").trim().replace(/^@/, "").toLowerCase();
    const scope = url.searchParams.get("company") ?? "";
    if (q.length < 2) return json({ users: [] });
    if (scope && !company(scope)) return problem(404, "company not found");
    const inside = new Set<string>();
    for (const [companyId, roster] of Object.entries(members)) {
      if (scope && companyId !== scope) continue;
      for (const m of roster) if (m.status === "active") inside.add(String(m.userUid));
    }
    const seen = new Set<string>();
    const everyone: Json[] = [];
    for (const roster of Object.values(members))
      for (const m of roster) {
        if (!m.handle || seen.has(String(m.userUid))) continue;
        seen.add(String(m.userUid));
        everyone.push(m);
      }
    for (const p of people) {
      if (seen.has(String(p.userUid))) continue;
      seen.add(String(p.userUid));
      everyone.push(p);
    }
    const hits = everyone
      .filter((p) => {
        const handle = String(p.handle).toLowerCase();
        const name = String(p.name ?? "").toLowerCase();
        const email = String(p.email ?? "").toLowerCase();
        return handle.startsWith(q) || name.startsWith(q) || email === q;
      })
      .map((p) => {
        const external = !inside.has(String(p.userUid));
        const email = String(p.email ?? "");
        return {
          uid: p.userUid,
          handle: p.handle,
          name: p.name ?? "",
          email: !external || email.toLowerCase() === q ? email : "",
          external,
        };
      })
      .sort(
        (a, b) =>
          Number(a.external) - Number(b.external) ||
          String(a.handle).localeCompare(String(b.handle)),
      )
      .slice(0, Number(url.searchParams.get("limit") ?? 10));
    return json({ users: hits });
  }
  if (path === "/api/v5/companies/upgrade-from-handle" && method === "POST") {
    const input = await body<{ newHandle: string; kgOption: string }>(request);
    const created = {
      id: uuid(),
      slug: "pat",
      name: "Pat",
      description: "",
      createdAt: nowISO(),
      kind: "company",
      mainKgID: "app_pat-main_uid-pat",
      role: "owner",
    };
    companies.push(created);
    members[created.id] = [
      {
        id: id("m"),
        userUid: "uid-pat",
        email: user.email,
        name: "Pat Lee",
        handle: input.newHandle,
        role: "owner",
        status: "active",
        createdAt: nowISO(),
      },
    ];
    return json({
      company: created,
      newHandle: input.newHandle,
      mainKgID: created.mainKgID,
      kgOption: input.kgOption,
    });
  }
  if (path === "/api/v5/company-invitations") return json({ invitations: myInvitations });
  if (path === "/api/v5/company-join-options") return json({ companies: joinOptions });
  if ((match = m(/^\/api\/v5\/company-invite-links\/([^/]+)$/))) {
    let token: string;
    try {
      token = decodeURIComponent(match[1]!);
    } catch {
      return problem(400, "invalid invitation token");
    }
    const link = Object.values(inviteLinks)
      .flat()
      .find((l) => l.token === token);
    return json({
      companyName: link ? "Omni Aura" : "Unknown",
      companySlug: link ? "omniaura" : "",
      audience: link?.audience ?? "",
      valid: Boolean(link?.active),
    });
  }
  if ((match = m(/^\/api\/v5\/company-invite-links\/([^/]+)\/redeem$/)) && method === "POST")
    return json({
      companyID: OMNI,
      companySlug: "omniaura",
      role: "member",
      status: "active",
    });
  if ((match = m(/^\/api\/v5\/company-invites\/([^/]+)\/accept$/)) && method === "POST")
    return json({ ok: true });

  function spendReport(companyId: string, period = 0) {
    return mockBillingSpend({
      now: Date.parse(nowISO()),
      companyId,
      period,
      userID: user.userID,
      userName: String(accounts.find((a) => a.userID === user.userID)?.displayName ?? ""),
      companies,
      members,
      policy: orgSpendPolicies[companyId],
    });
  }

  if (path === "/api/v5/billing/spend" && method === "GET") {
    const period = Number(url.searchParams.get("period") ?? 0);
    const spend = spendReport(
      url.searchParams.get("companyId") ?? "",
      Number.isInteger(period) ? period : -1,
    );
    return spend.status === 200
      ? json(spend.body)
      : problem(spend.status, String(spend.body.message));
  }

  if ((match = m(/^\/api\/v5\/companies\/([^/]+)(?:\/(.*))?$/))) {
    const companyId = match[1]!;
    const rest = match[2] ?? "";
    const c = company(companyId);
    if (!c) return problem(404, "company not found");
    const manager = canManage(companyId);
    const forbid = () => problem(403, "this action requires the owner or admin role");
    if (rest === "billing/spend-controls" && (method === "GET" || method === "PATCH")) {
      const active = (members[companyId] ?? []).filter((member) => member.status === "active");
      const ownerUID = String(active.find((member) => member.role === "owner")?.userUid ?? "");
      const fundingOwner = ownerUID === user.userID;
      if (!active.some((member) => member.userUid === user.userID))
        return problem(404, "company not found");
      const policy = (orgSpendPolicies[companyId] ??= { memberLimits: {} });
      if (method === "PATCH") {
        if (!fundingOwner) return problem(403, "only the funding owner can update spend limits");
        const change: OrgSpendControlChange | null = await request.json().catch(() => null);
        if (!change || typeof change !== "object" || Array.isArray(change))
          return problem(400, "invalid spend limits request");
        const valid = (value: number) => Number.isSafeInteger(value) && value >= 0;
        if (
          [change.orgLimitCreditUnits, change.defaultMemberLimitCreditUnits].some(
            (value) => value !== undefined && !valid(value),
          ) ||
          (change.memberLimits !== undefined && !Array.isArray(change.memberLimits)) ||
          (change.memberLimits ?? []).some(
            (row) =>
              !row ||
              !active.some((member) => member.userUid === row.userUID) ||
              (row.limitCreditUnits !== null && !valid(row.limitCreditUnits)),
          )
        ) {
          return problem(400, "invalid spend limit");
        }
        if (change.orgLimitAutomatic) delete policy.orgLimitCreditUnits;
        else if (change.orgLimitCreditUnits !== undefined)
          policy.orgLimitCreditUnits = change.orgLimitCreditUnits;
        if (change.defaultMemberLimitAutomatic) delete policy.defaultMemberLimitCreditUnits;
        else if (change.defaultMemberLimitCreditUnits !== undefined)
          policy.defaultMemberLimitCreditUnits = change.defaultMemberLimitCreditUnits;
        // A null override clears even the seeded demo value for that member.
        for (const row of change.memberLimits ?? [])
          policy.memberLimits[row.userUID] = row.limitCreditUnits;
      }
      const report = spendReport(companyId);
      const byMember = report.body.byMember as Array<{ key: string; creditUnits: number }>;
      // Like GetCompanySpendControls, members can read the shared limits and
      // their own row. The funding owner can read all member rows.
      return json({
        ownerFunded: Boolean(ownerUID),
        ownerUID,
        ...mockSpendLimits(policy),
        members: active
          .filter((member) => fundingOwner || member.userUid === user.userID)
          .map((member) => ({
            userUID: member.userUid,
            usedCreditUnits: byMember.find((row) => row.key === member.userUid)?.creditUnits ?? 0,
            ...mockMemberSpendLimit(member, policy),
          })),
      });
    }
    if (rest === "" && method === "GET") return json(c);
    if (rest === "" && method === "PATCH") {
      if (!manager) return forbid();
      const input = await body<{
        name?: string;
        description?: string;
        toolApprovalExpiryMinutes?: number;
      }>(request);
      const expiry = input.toolApprovalExpiryMinutes;
      if (expiry !== undefined && (!Number.isInteger(expiry) || expiry < 0 || expiry > 525600))
        return problem(400, "tool approval expiry must be between 0 (never) and 525600 minutes");
      if (input.name !== undefined) c.name = input.name;
      if (input.description !== undefined) c.description = input.description;
      if (expiry !== undefined) c.toolApprovalExpiryMinutes = expiry;
      return json(c);
    }
    if (rest === "" && method === "DELETE") {
      if (c.role !== "owner") return forbid();
      companies.splice(companies.indexOf(c), 1);
      return json(undefined, 204);
    }
    if (rest === "slug" && method === "PATCH") {
      if (!manager) return forbid();
      const input = await body<{ slug: string }>(request);
      const slug = input.slug.toLowerCase().replace(/[^a-z0-9-]/g, "");
      if (!slug) return problem(422, "handle is invalid");
      if (companies.some((o) => o !== c && o.slug === slug))
        return problem(409, `@${slug} is taken`);
      c.slug = slug;
      return json(c);
    }
    if (rest === "promote-to-team" && method === "POST") {
      c.kind = "company";
      return json(c);
    }
    if (rest === "lifecycle")
      return json({
        apps: apps.filter((a) => a.ownerCompanyId === companyId && a.kind === "app").length,
        graphs: apps.filter((a) => a.ownerCompanyId === companyId && a.kind === "graph").length,
        keys: 3,
        members: (members[companyId] ?? []).filter((mm) => mm.status === "active").length,
        domains: (domains[companyId] ?? []).length,
      });
    if (rest === "merge" && method === "POST") {
      if (c.role !== "owner") return forbid();
      const input = await body<{ targetCompanyId: string }>(request);
      const target = company(input.targetCompanyId);
      if (!target) return problem(404, "target not found");
      if (target === c) return problem(400, "choose a different company");
      if (target.role !== "owner") return forbid();
      for (const app of apps)
        if (app.ownerCompanyId === companyId) app.ownerCompanyId = String(target.id);
      companies.splice(companies.indexOf(c), 1);
      return json({
        target,
        moved: { apps: 1, graphs: 2, keys: 1, members: 1, domains: 0 },
      });
    }
    if (rest === "metrics/subscribers") {
      const series = Array.from({ length: 30 }, (_, i) => ({
        date: new Date(Date.parse(nowISO()) - (29 - i) * 86_400_000).toISOString().slice(0, 10),
        new: (i * 7) % 5,
        cumulative: 40 + Math.round(i * 2.3 + Math.sin(i) * 3),
      }));
      return json({
        kgID: c.mainKgID,
        currentSubscribers: series.at(-1)?.cumulative ?? 0,
        series,
      });
    }
    if (rest === "members" && method === "GET") return json({ members: members[companyId] ?? [] });
    if (rest === "members" && method === "POST") {
      if (!manager) return forbid();
      const input = await body<{ email?: string; uid?: string; role?: string }>(request);
      const email = input.email?.trim().toLowerCase() ?? "";
      if (email.endsWith("@omni.test") || input.uid) {
        const added = {
          id: id("m"),
          userUid: input.uid ?? `uid-${email.split("@")[0]}`,
          email,
          name: "",
          handle: "",
          role: input.role ?? "member",
          status: "active",
          createdAt: nowISO(),
        };
        (members[companyId] ??= []).push(added);
        return json(added);
      }
      const invite = {
        id: id("inv"),
        email,
        role: input.role ?? "member",
        status: "pending",
        expiresAt: new Date(Date.parse(nowISO()) + 14 * 86_400_000).toISOString(),
        acceptURL: `https://app.heyditto.ai/companies/accept/${id("tok")}`,
      };
      (invites[companyId] ??= []).push(invite);
      return json(invite, 202);
    }
    if ((match = rest.match(/^members\/([^/]+)\/resend$/)) && method === "POST") {
      if (!manager) return forbid();
      const member = (members[companyId] ?? []).find((mm) => mm.id === match![1]);
      if (!member) return problem(404, "member not found");
      if (member.status !== "invited") return problem(409, "no pending invitation to resend");
      return json(undefined, 204);
    }
    if ((match = rest.match(/^members\/([^/]+)$/))) {
      if (!manager) return forbid();
      const list = members[companyId] ?? [];
      const member = list.find((mm) => mm.id === match![1]);
      if (!member) return problem(404, "member not found");
      if (method === "PATCH") {
        const input = await body<{ role: string }>(request);
        member.role = input.role;
        return json(member);
      }
      if (method === "DELETE") {
        list.splice(list.indexOf(member), 1);
        return json(undefined, 204);
      }
    }
    if (rest === "membership/accept" || rest === "membership/decline") {
      const idx = myInvitations.findIndex((i) => i.companyID === companyId);
      if (idx >= 0) myInvitations.splice(idx, 1);
      return json({ ok: true });
    }
    if (rest === "invites" && method === "GET") return json({ invites: invites[companyId] ?? [] });
    if (rest === "invites" && method === "POST") {
      const input = await body<{ email: string; role?: string }>(request);
      const invite = {
        id: id("inv"),
        email: input.email,
        role: input.role ?? "member",
        status: "pending",
        expiresAt: new Date(Date.parse(nowISO()) + 14 * 86_400_000).toISOString(),
        acceptURL: `https://app.heyditto.ai/companies/accept/${id("tok")}`,
      };
      (invites[companyId] ??= []).push(invite);
      return json(invite, 201);
    }
    if ((match = rest.match(/^invites\/([^/]+)\/resend$/)) && method === "POST") {
      const invite = (invites[companyId] ?? []).find((i) => i.id === match![1]);
      if (!invite) return problem(404, "no pending invite to resend");
      invite.expiresAt = new Date(Date.parse(nowISO()) + 14 * 86_400_000).toISOString();
      invite.acceptURL = `https://app.heyditto.ai/companies/accept/${id("tok")}`;
      return json(invite);
    }
    if ((match = rest.match(/^invites\/([^/]+)$/)) && method === "DELETE") {
      invites[companyId] = (invites[companyId] ?? []).filter((i) => i.id !== match![1]);
      return json(undefined, 204);
    }
    if (rest === "domains" && method === "GET") return json({ domains: domains[companyId] ?? [] });
    if (rest === "domains" && method === "POST") {
      const input = await body<{ domain: string; autoJoinRole?: string }>(request);
      const domain = {
        id: id("dom"),
        domain: input.domain.toLowerCase(),
        autoJoinRole: input.autoJoinRole ?? "member",
      };
      (domains[companyId] ??= []).push(domain);
      return json(domain, 201);
    }
    if ((match = rest.match(/^domains\/([^/]+)$/)) && method === "DELETE") {
      domains[companyId] = (domains[companyId] ?? []).filter((d) => d.id !== match![1]);
      return json(undefined, 204);
    }
    if (rest === "enterprise-auth" && (method === "GET" || method === "PUT")) {
      // Owners and admins only, for reading the setup values as for changing them.
      if (!manager) return forbid();
      if (method === "PUT") {
        const input = await body<{ enabled?: boolean; trustedIssuer?: string }>(request);
        const issuer = (input.trustedIssuer ?? "").trim();
        if (!/^https:\/\/[^\s/?#]+[^\s?#]*$/.test(issuer))
          return json(
            { error: "invalid_trusted_issuer", message: "enter an https:// issuer URL" },
            400,
          );
        enterpriseAuth[companyId] = { enabled: Boolean(input.enabled), trustedIssuer: issuer };
      }
      const saved = enterpriseAuth[companyId];
      return json({
        enabled: saved?.enabled ?? false,
        trustedIssuer: saved?.trustedIssuer ?? "",
        issuerKind: saved
          ? saved.trustedIssuer.startsWith("https://identity.anthropic.com/issuers/")
            ? "claude"
            : "idp"
          : "",
        tenantId: companyId,
        authorizationServer: "https://api.heyditto.ai",
        mcpServerUrl: "https://api.heyditto.ai/mcp",
        clientIds: ["https://claude.ai/oauth/mcp-oauth-client-metadata"],
        setupDocsUrl: "https://heyditto.ai/docs/enterprise-auto-connect",
      });
    }
    if (rest === "join" && method === "POST") return json({ ok: true });
    if (rest === "invite-links" && method === "GET")
      return json({ links: inviteLinks[companyId] ?? [] });
    if (rest === "invite-links" && method === "POST") {
      const input = await body<{
        audience: string;
        allowedDomains?: string[];
        allowedEmails?: string[];
        role?: string;
        expiresInDays?: number;
      }>(request);
      const token = id("tok");
      const link = {
        id: id("lnk"),
        url: `https://app.heyditto.ai/companies/join/${token}`,
        token,
        audience: input.audience,
        allowedDomains: input.allowedDomains ?? [],
        allowedEmails: input.allowedEmails ?? [],
        role: input.role ?? "member",
        useCount: 0,
        createdAt: nowISO(),
        expiresAt: input.expiresInDays
          ? new Date(Date.parse(nowISO()) + input.expiresInDays * 86_400_000).toISOString()
          : "",
        revokedAt: "",
        active: true,
      };
      (inviteLinks[companyId] ??= []).push(link);
      return json(link, 201);
    }
    if ((match = rest.match(/^invite-links\/([^/]+)$/)) && method === "DELETE") {
      const link = (inviteLinks[companyId] ?? []).find((l) => l.id === match![1]);
      if (link) {
        link.revokedAt = nowISO();
        link.active = false;
      }
      return json(undefined, 204);
    }
    if (rest === "mcp-servers" && method === "GET")
      return json({
        servers: mcpConnections[companyId] ?? [],
        canManage: canManage(companyId),
      });
    if (rest === "mcp-servers" && method === "POST") {
      if (!canManage(companyId)) return forbid();
      const input = await body<{
        name?: string;
        description?: string;
        transport?: string;
        config?: {
          url?: string;
          authType?: string;
          headers?: Record<string, string>;
        };
      }>(request);
      const name = (input.name ?? "").trim();
      if (!name) return problem(400, "name is required");
      const list = (mcpConnections[companyId] ??= []);
      if (
        list.some((c) => String((c as { name: string }).name).toLowerCase() === name.toLowerCase())
      )
        return problem(409, "an MCP connection with that name already exists in this organization");
      const connection = {
        id: uuid(),
        companyId,
        name,
        description: input.description ?? "",
        transport: input.transport ?? "streamable_http",
        // Mirrors mcp.ToolPrefix: lowercase, non-alphanumeric runs to
        // underscores. The UI shows this, so getting it wrong here would make
        // the mock disagree with the real backend about a visible value.
        prefix:
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "") || "mcp",
        connectedByUid: "uid-pat",
        oauthStatus: (input.config?.authType ?? "oauth") === "oauth" ? "not_connected" : "",
        enabled: true,
        createdAt: nowISO(),
        updatedAt: nowISO(),
        config: {
          url: input.config?.url ?? "",
          authType: input.config?.authType ?? "oauth",
          // Values are dropped on purpose: the real API stores them encrypted
          // and never reads them back, and a mock that echoed them would let a
          // leak pass QA.
          headerNames: Object.keys(input.config?.headers ?? {}),
        },
      };
      list.push(connection);
      return json(connection, 201);
    }
    if ((match = rest.match(/^mcp-servers\/([^/]+)$/)) && method === "PATCH") {
      if (!canManage(companyId)) return forbid();
      const list = mcpConnections[companyId] ?? [];
      const connection = list.find((c) => (c as { id: string }).id === match![1]) as
        | Record<string, Json>
        | undefined;
      if (!connection) return problem(404, "MCP connection not found");
      const input = await body<{
        name?: string;
        enabled?: boolean;
        description?: string;
      }>(request);
      // The prefix is deliberately NOT updated on rename: it is what an
      // endpoint's tool selection is keyed on.
      if (input.name !== undefined) connection.name = input.name;
      if (input.description !== undefined) connection.description = input.description;
      if (input.enabled !== undefined) connection.enabled = input.enabled;
      connection.updatedAt = nowISO();
      return json(connection);
    }
    if ((match = rest.match(/^mcp-servers\/([^/]+)$/)) && method === "DELETE") {
      if (!canManage(companyId)) return forbid();
      const list = mcpConnections[companyId] ?? [];
      const index = list.findIndex((c) => (c as { id: string }).id === match![1]);
      if (index < 0) return problem(404, "MCP connection not found");
      list.splice(index, 1);
      return json(undefined, 204);
    }
    if (rest === "mcp-connection-requests" && method === "GET")
      return json({ requests: mcpRequests[companyId] ?? [] });
    if ((match = rest.match(/^mcp-connection-requests\/([^/]+)$/)) && method === "PATCH") {
      if (!canManage(companyId)) return forbid();
      const input = await body<{ status: string }>(request);
      if (input.status !== "approved" && input.status !== "denied")
        return problem(400, "invalid decision");
      const list = mcpRequests[companyId] ?? [];
      const req = list.find((r) => r.id === match![1]);
      if (!req) return problem(404, "request not found");
      if (input.status === "denied") list.splice(list.indexOf(req), 1);
      else {
        req.status = "approved";
        req.reviewedAt = nowISO();
      }
      return json({ id: req.id, status: input.status });
    }
    if (rest === "graphs" && method === "GET") {
      const list = apps
        .filter((a) => a.ownerCompanyId === companyId && !a.archived)
        .map((a) => ({
          appID: a.appID,
          kgID: `app_${a.appID}_uid-pat`,
          name: a.name,
          kind: a.kind,
          role: c.role === "member" ? "editor" : "owner",
          slug: a.slug,
          path: a.slug === c.slug ? "" : graphPath(a),
          parentGroupId: a.parentAppID || "",
          isMain: a.slug === c.slug,
        }));
      const shared = Object.entries(shares).flatMap(([appID, list]) =>
        list.some(
          (s) => s.subjectType === "company" && s.subjectId === companyId && s.role !== "owner",
        )
          ? apps
              .filter((a) => a.appID === appID)
              .map((a) => ({
                appID: a.appID,
                kgID: `app_${a.appID}_uid-pat`,
                name: a.name,
                kind: a.kind,
                role: list.find((s) => s.subjectId === companyId)?.role,
                slug: a.slug,
                path: graphPath(a),
                parentGroupId: "",
                isMain: false,
              }))
          : [],
      );
      return json({ graphs: [...list, ...shared] });
    }
    if (rest === "provision-graph" && method === "POST") {
      c.mainKgID = `app_${c.slug}-main_uid-pat`;
      return json(c);
    }
    if (rest === "provider-keys" && method === "GET")
      return json({
        keys: companyKeys[companyId] ?? [],
        events: manager ? (companyKeyEvents[companyId] ?? []) : [],
        canManage: manager,
      });
    if (rest === "provider-keys" && method === "POST") {
      if (!manager) return forbid();
      const input = await body<Json>(request);
      const key = {
        id: uuid(),
        provider: String(input.provider ?? input.catalogSlug ?? ""),
        catalogSlug: String(input.catalogSlug ?? input.provider ?? ""),
        keyHint: String(input.key ?? "").slice(-4),
        keyType: String(input.keyType ?? "authorization"),
        baseUrlOverride: String(input.baseUrlOverride ?? ""),
        templateParams: input.templateParams ?? {},
        source: "direct",
        sharedFromUid: "",
        addedByUid: user.userID,
        priority: Number(input.priority ?? 100),
        enabled: true,
        createdAt: nowISO(),
        updatedAt: nowISO(),
        lastUsedAt: null,
      };
      (companyKeys[companyId] ??= []).push(key);
      (companyKeyEvents[companyId] ??= []).push({
        id: next(),
        keyId: key.id,
        actorUid: user.userID,
        event: "added",
        provider: key.provider,
        meta: {},
        createdAt: nowISO(),
      });
      return json(key, 201);
    }
    if ((match = rest.match(/^provider-keys\/([^/]+)$/))) {
      if (!manager) return forbid();
      const list = companyKeys[companyId] ?? [];
      const key = list.find((k) => k.id === match![1]);
      if (!key) return problem(404, "key not found");
      if (method === "DELETE") {
        list.splice(list.indexOf(key), 1);
        return json(undefined, 204);
      }
      const input = await body<Json>(request);
      if (input.enabled !== undefined) key.enabled = input.enabled;
      if (input.priority !== undefined) key.priority = Number(input.priority);
      if (input.key) key.keyHint = String(input.key).slice(-4);
      key.updatedAt = nowISO();
      return json(key);
    }
    if (rest === "credits" && method === "GET") {
      const credits = companyCredits[companyId] ?? {
        balanceTokens: 0,
        balanceMillicents: 0,
        allowances: [],
        purchases: [],
      };
      return json({
        ...credits,
        purchases: manager ? credits.purchases : undefined,
        canManage: manager,
      });
    }
    if (rest === "credits/checkout" && method === "POST") {
      if (!manager) return forbid();
      const input = await body<{ successUrl?: string }>(request);
      return json({ url: input.successUrl ?? `${url.origin}/mock-checkout` });
    }
    if (rest === "credits/transfer" && method === "POST") {
      if (c.role !== "owner") return forbid();
      const input = await body<{ tokens: number }>(request);
      if (!Number.isSafeInteger(input.tokens) || input.tokens <= 0)
        return problem(400, "tokens must be a positive whole number");
      const credits = (companyCredits[companyId] ??= {
        balanceTokens: 0,
        balanceMillicents: 0,
        allowances: [],
        purchases: [],
      });
      if (Number(input.tokens) > 50_000_000_000)
        return problem(402, "your personal balance does not cover that transfer");
      credits.balanceTokens = Number(credits.balanceTokens) + Number(input.tokens);
      const purchaseId = next();
      const paymentId = `transfer:${user.userID}:${seq()}`;
      (credits.purchases as Json[]).unshift({
        id: purchaseId,
        paymentId,
        createdByUid: user.userID,
        cents: 0,
        tokens: Number(input.tokens),
        createdAt: nowISO(),
      });
      return json({
        balanceTokens: credits.balanceTokens,
        transferredTokens: Number(input.tokens),
        paymentId,
      });
    }
    if ((match = rest.match(/^credits\/allowances\/([^/]+)$/))) {
      if (!manager) return forbid();
      if (method !== "PUT" && method !== "DELETE") return problem(405, "method not allowed");
      const credits = (companyCredits[companyId] ??= {
        balanceTokens: 0,
        balanceMillicents: 0,
        allowances: [],
        purchases: [],
      });
      const list = credits.allowances as Json[];
      const existing = list.find((a) => a.memberUid === match![1]);
      if (method === "DELETE") {
        if (existing) list.splice(list.indexOf(existing), 1);
        return json(undefined, 204);
      }
      const input = await body<{
        period?: string;
        limitTokens?: number | null;
        enabled?: boolean;
      }>(request);
      const next = {
        memberUid: match[1]!,
        period: input.period ?? existing?.period ?? "monthly",
        limitTokens: input.limitTokens ?? null,
        usedTokens: existing?.usedTokens ?? 0,
        windowStart: existing?.windowStart ?? nowISO(),
        enabled: input.enabled ?? true,
        grantedByUid: user.userID,
      };
      if (existing) Object.assign(existing, next);
      else list.push(next);
      return json(next);
    }
    if (rest === "usage" && method === "GET") {
      // Backend main (GetCompanyUsage, company_credits.go:432-466): the last
      // month unless from/to say otherwise, and the window in the answer.
      // Managers see the organization, a member only their own rows. Ditto
      // Review's billed runs are company_spend rows like any other traffic.
      const at = Date.parse(nowISO());
      // An unparseable from/to falls back to the default rather than throwing.
      const parsed = (name: string, fallback: number) => {
        const value = Date.parse(url.searchParams.get(name) ?? "");
        return Number.isNaN(value) ? fallback : value;
      };
      const monthAgo = new Date(at);
      monthAgo.setUTCMonth(monthAgo.getUTCMonth() - 1);
      const from = parsed("from", monthAgo.getTime());
      const to = parsed("to", at + 60_000);
      return json({
        groupBy: url.searchParams.get("groupBy") ?? "member",
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        rows: usageRows(
          url.searchParams.get("groupBy") ?? "member",
          manager ? "" : user.userID,
          reviewSpendRows(state, from, to, companyId),
          companyId,
        ),
      });
    }
    return problem(404, `no mock for ${method} ${path}`);
  }

  // --- graphs / apps ---
  if (path === "/api/v5/graphs" && method === "GET")
    return json({
      graphs: apps
        .filter((a) => a.ownerCompanyId === "" || a.ownerCompanyId === companies[0]!.id || true)
        .filter((a) => !a.ownerCompanyId || a.ownerCompanyId === OMNI)
        .map(graphView),
    });
  if (path === "/api/v5/graphs" && method === "POST") {
    const input = await body<{
      name: string;
      companyId?: string;
      parentAppID?: string;
      parentGroupId?: string;
    }>(request);
    if (!input.name?.trim()) return problem(400, "name is required");
    // Like the backend: a company-owned parent makes the child company-owned too,
    // and a parent from another company is rejected.
    const parentId = (input.parentGroupId || input.parentAppID || "").trim();
    const parent = parentId ? apps.find((a) => a.appID === parentId && !a.archived) : undefined;
    if (parentId && !parent) return problem(404, "parent app not found");
    if (parent?.ownerCompanyId && input.companyId && input.companyId !== parent.ownerCompanyId)
      return problem(400, "parent belongs to another company");
    const companyId = input.companyId || parent?.ownerCompanyId || "";
    if (companyId && !canManage(companyId))
      return problem(403, "this action requires the owner or admin role");
    const slug = input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (
      companyId &&
      apps.some((a) => a.ownerCompanyId === companyId && !a.archived && a.slug === slug)
    )
      return problem(409, `@${slug} is already taken in this organization`);
    const created: App = {
      appID: `${slug}-${id("g")}`,
      name: input.name.trim(),
      slug,
      kind: "graph",
      parentAppID: parent?.appID ?? "",
      enabled: true,
      archived: false,
      createdAt: nowISO(),
      ownerCompanyId: companyId,
    };
    apps.push(created);
    return json(graphView(created), 201);
  }
  if ((match = m(/^\/api\/v5\/graphs\/([^/]+)\/promote$/)) && method === "POST") {
    const app = apps.find((a) => a.appID === match![1]);
    if (!app) return problem(404, "graph not found");
    const input = await body<{ companyId: string }>(request);
    if (
      (app.ownerCompanyId && !canManage(app.ownerCompanyId)) ||
      (input.companyId && !canManage(input.companyId))
    )
      return problem(403, "this action requires the owner or admin role");
    app.kind = "app";
    app.ownerCompanyId = input.companyId;
    return json(graphView(app));
  }
  if ((match = m(/^\/api\/v5\/graphs\/([^/]+)\/shares(?:\/([^/]+))?$/))) {
    const appID = match[1]!;
    if (method === "GET") {
      const app = apps.find((entry) => entry.appID === appID);
      const grants = shares[appID] ?? [];
      const owner = app?.ownerCompanyId;
      return json({
        shares:
          owner &&
          !grants.some(
            (grant) =>
              grant.subjectType === "company" &&
              grant.subjectId === owner &&
              grant.role === "owner",
          )
            ? [
                ...grants,
                {
                  id: `owner-${appID}`,
                  subjectType: "company",
                  subjectId: owner,
                  role: "owner",
                },
              ]
            : grants,
      });
    }
    if (method === "POST") {
      const input = await body<{
        companyId?: string;
        userEmail?: string;
        userUsername?: string;
        role?: string;
      }>(request);
      const share = input.companyId
        ? {
            id: id("acl"),
            subjectType: "company",
            subjectId: input.companyId,
            role: input.role ?? "viewer",
            subjectName: company(input.companyId)?.name ?? "",
            subjectUsername: company(input.companyId)?.slug ?? "",
          }
        : {
            id: id("acl"),
            subjectType: "user",
            subjectId: `uid-${input.userUsername ?? input.userEmail}`,
            role: input.role ?? "viewer",
            subjectEmail: input.userEmail ?? "",
            subjectUsername: input.userUsername ?? "",
            subjectName: "",
          };
      (shares[appID] ??= []).push(share);
      return json(share, 201);
    }
    if (method === "DELETE") {
      shares[appID] = (shares[appID] ?? []).filter((s) => s.id !== match![2]);
      return json(undefined, 204);
    }
  }
  if (path === "/api/v5/graph-transfers/incoming") return json({ transfers: incomingTransfers });
  if ((match = m(/^\/api\/v5\/graph-transfers\/(\d+)\/(accept|decline)$/)) && method === "POST") {
    const idx = incomingTransfers.findIndex((t) => t.transferId === Number(match![1]));
    if (idx >= 0) {
      const t = incomingTransfers.splice(idx, 1)[0]!;
      if (match[2] === "accept") {
        const app = apps.find((a) => a.appID === t.appID);
        if (app) app.ownerCompanyId = t.targetType === "company" ? OMNI : "";
        else
          apps.push({
            appID: t.appID as string,
            name: t.graphName as string,
            slug: String(t.appID),
            kind: "graph",
            parentAppID: "",
            enabled: true,
            archived: false,
            createdAt: nowISO(),
            ownerCompanyId: t.targetType === "company" ? OMNI : "",
          });
      }
    }
    return json({ ok: true });
  }
  if (path === "/api/v5/mcp/tools") return json({ tools: mcpTools });
  if (path === "/api/v5/inference/tools") return json({ tools: mcpTools });

  const mayDecideApproval = (approval: Record<string, Json>) => {
    const companyId = String(approval.companyId ?? "");
    if (companyId && canManage(companyId)) return true;
    const endpoint = endpoints.find((e) => e.id === String(approval.endpointId ?? ""));
    return (
      !!endpoint &&
      (endpoint.companyId ?? "") === companyId &&
      endpoint.createdByUid === user.userID
    );
  };
  // History: every call, settled or not, newest first. Reading it needs deciding
  // authority, like the real endpoint — a member does not see results.
  if (path === "/api/v5/tool-approvals/history" && method === "GET") {
    const company = url.searchParams.get("company") ?? "";
    if (company && !canManage(company))
      return problem(403, "this action requires the owner or admin role");
    const list = (name: string) => (url.searchParams.get(name) ?? "").split(",").filter(Boolean);
    const resolutions = list("resolution");
    const statuses = list("status");
    const sensitive = url.searchParams.get("sensitive") === "1";
    const before = url.searchParams.get("before") ?? "";
    const limit = Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50);
    const rows = (toolApprovals as Record<string, Json>[])
      .filter((a) => {
        const companyId = String(a.companyId ?? "");
        if (company ? companyId !== company : !mayDecideApproval(a)) return false;
        if (sensitive && a.tier !== "gated") return false;
        if (resolutions.length && !resolutions.includes(String(a.resolution ?? ""))) return false;
        if (statuses.length && !statuses.includes(String(a.status))) return false;
        return !before || String(a.createdAt) < before;
      })
      .sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
    const page = rows.slice(0, limit);
    return json({
      approvals: page,
      nextBefore: rows.length > limit ? String(page[page.length - 1]!.createdAt) : "",
    });
  }
  if ((match = path.match(/^\/api\/v5\/tool-approvals\/([^/]+)$/)) && method === "GET") {
    const one = toolApprovals.find((a) => (a as { id: string }).id === match![1]);
    if (!one) return problem(404, "tool approval not found");
    // Same authority as the real GetToolApproval: authorized exactly like a
    // decision, and 404 (not 403) to anyone who could not answer it.
    if (!mayDecideApproval(one as Record<string, Json>))
      return problem(404, "tool approval not found");
    return json(one);
  }
  // The connected-app confirmation an approved call is waiting on: approving
  // runs it (the outer row then reads applied), denying settles it rejected.
  if (
    (match = path.match(
      /^\/api\/v2\/users\/([^/]+)\/composio\/actions\/([^/]+)\/(approve|deny)$/,
    )) &&
    method === "POST"
  ) {
    const [, uid, proposalId, decision] = match;
    const row = (toolApprovals as Record<string, Json>[]).find(
      (a) => (a.confirmation as { proposalId?: string } | undefined)?.proposalId === proposalId,
    );
    if (!row || uid !== user.userID) return problem(404, "The action proposal was not found.");
    const confirmation = row.confirmation as Record<string, Json>;
    if (confirmation.status !== "awaiting_confirmation") return problem(409, "not pending");
    confirmation.status = decision === "approve" ? "approved" : "denied";
    confirmation.approvePath = "";
    confirmation.denyPath = "";
    row.status = decision === "approve" ? "applied" : "rejected";
    row.error =
      decision === "approve"
        ? ""
        : "Approved here, but the second confirmation was declined. It did not run.";
    if (decision === "approve") row.result = { deleted: "ENG-377" };
    return json({ id: proposalId, status: confirmation.status });
  }
  if (path === "/api/v5/tool-approvals" && method === "GET") {
    const company = url.searchParams.get("company") ?? "";
    const endpointId = url.searchParams.get("endpoint") ?? "";
    // Approved calls still awaiting a second confirmation have not run, and
    // the real queue keeps them (DITTO-1337).
    let rows = toolApprovals.filter((a) => {
      const status = (a as { status: string }).status;
      return status === "pending" || status === "awaiting_confirmation";
    });
    // canDecide mirrors the real handler: reading an endpoint's queue is wider
    // than deciding it, so a member gets the rows and `false`. The mock used to
    // omit the field entirely, which made it impossible to QA a client that
    // hides its buttons on it — and made a member scenario look decidable when
    // production answers 404.
    let canDecide = true;
    if (company) {
      // `problem` directly, not forbid(): that helper is scoped to the
      // /api/v5/companies/{id} block above and is not in scope here. Calling it
      // threw a ReferenceError, so the member path — the one this branch exists
      // to refuse — answered 500 instead of 403.
      if (!canManage(company)) return problem(403, "this action requires the owner or admin role");
      rows = rows.filter((a) => (a as { companyId: string }).companyId === company);
    } else if (endpointId) {
      rows = rows.filter((a) => (a as { endpointId: string }).endpointId === endpointId);
      const endpoint = endpoints.find((e) => e.id === endpointId);
      // Deciding is the company's managers' (or the endpoint owner's), as in
      // the server's canSeeEndpointApprovals: an endpoint-level manage grant
      // is not standing to release a held call.
      if (!endpoint || (!endpoint.companyId && endpoint.createdByUid !== user.userID))
        return problem(404, "endpoint not found");
      canDecide = mayDecideForEndpoint(endpoint);
    } else {
      // The default queue is what the caller can DECIDE: their own rows plus
      // the organizations they manage. Matches
      // ListPendingToolApprovalsForDecider — before that query gained the
      // organization disjunct a manager saw an empty queue here, and
      // ditto-app's notification pane reads exactly this list to tell a live
      // approval from a settled one.
      rows = rows.filter((row) => mayDecideApproval(row as Record<string, Json>));
    }
    return json({ approvals: rows, canDecide });
  }
  // Batch decision: N independent decisions, each reported on its own, the same
  // contract as the real endpoint (200 with one result per distinct id).
  if (path === "/api/v5/tool-approvals/decide" && method === "POST") {
    const input = await body<{ ids?: string[]; decision?: string }>(request).catch(
      () => ({}) as { ids?: string[]; decision?: string },
    );
    if (input.decision !== "approve" && input.decision !== "reject")
      return problem(400, 'decision must be "approve" or "reject"');
    if (!input.ids?.length) return problem(400, "ids must not be empty");
    const results = [...new Set(input.ids)].map((approvalId) => {
      const approval = toolApprovals.find((a) => (a as { id: string }).id === approvalId) as
        | Record<string, Json>
        | undefined;
      if (!approval || !mayDecideApproval(approval))
        return {
          id: approvalId,
          error: { status: 404, message: "tool approval not found" },
        };
      if (approval.status !== "pending")
        return {
          id: approvalId,
          error: { status: 409, message: "this approval is no longer pending" },
        };
      if (input.decision === "approve") {
        approval.status = "applied";
        approval.resolution = "approved";
        approval.result = { ok: true, tool: approval.toolName };
      } else {
        approval.status = "rejected";
      }
      approval.decidedByUid = "founder";
      approval.executedAt = nowISO();
      return { id: approvalId, approval };
    });
    return json({ results });
  }
  if (
    (match = path.match(/^\/api\/v5\/tool-approvals\/([^/]+)\/(approve|reject)$/)) &&
    method === "POST"
  ) {
    const approval = toolApprovals.find((a) => (a as { id: string }).id === match![1]) as
      | Record<string, Json>
      | undefined;
    if (!approval || !mayDecideApproval(approval)) return problem(404, "tool approval not found");
    // Claim-then-execute: a second decision on the same row is a conflict, not
    // a second side effect. The real server enforces this in SQL.
    if (approval.status !== "pending") return problem(409, "this approval is no longer pending");
    if (match![2] === "approve") {
      const input = await body<{ always?: boolean }>(request).catch(
        () => ({}) as { always?: boolean },
      );
      const alwaysEndpoint = input.always
        ? (endpoints.find((e) => e.id === approval.endpointId) as
            | { autoApproveTools?: string[] }
            | undefined)
        : undefined;
      // Same refusal as the real endpoint: "always" with nothing to add the tool
      // to is a 400, not a silent success.
      if (input.always && !alwaysEndpoint)
        return problem(400, "always allow is only available for calls made through an endpoint");
      approval.status = "applied";
      approval.resolution = "approved";
      approval.decidedByUid = "founder";
      // What the tool returned — the JSON a person approving a Jira issue wants
      // to be able to read afterwards.
      approval.result = {
        ok: true,
        tool: approval.toolName,
        key: "ENG-" + (400 + toolApprovals.length),
      };
      if (alwaysEndpoint) {
        alwaysEndpoint.autoApproveTools = [
          ...new Set([...(alwaysEndpoint.autoApproveTools ?? []), String(approval.toolName)]),
        ];
      }
    } else {
      approval.status = "rejected";
    }
    approval.executedAt = nowISO();
    return json(approval);
  }
  if (path === "/api/v5/admin/scopes") return json(adminScopes);
  if ((match = m(/^\/api\/v5\/consent-profile\/([^/]+)$/)) && method === "GET") {
    const app = apps.find((a) => a.appID === match![1]);
    if (!app) return problem(404, "app not found");
    const meta = (app.metadata as Json | undefined) ?? {};
    return json({
      appID: app.appID,
      name: app.name,
      iconUrl: "",
      description: String(meta.description ?? ""),
      landingURL: String(meta.landingURL ?? ""),
      appURL: String(meta.appURL ?? ""),
      ownerName: company(app.ownerCompanyId)?.name ?? "",
      enabled: app.enabled,
      rationale: (app.consentRationale as Record<string, string> | undefined) ?? {},
      endpoints: endpoints
        .filter((e) => e.appId === app.appID)
        .map((e) => ({
          slug: e.slug,
          name: e.name,
          model: e.model,
          billing: e.appBilling ?? "user",
        })),
      callbackOrigins: [],
    });
  }
  if (path === "/api/v5/admin/apps" && method === "GET") {
    const companyId = url.searchParams.get("company") ?? "";
    if (!companyId) return problem(400, "company is required");
    return json({
      apps: apps.filter((a) => a.ownerCompanyId === companyId && a.kind === "app").map(graphView),
    });
  }
  if (path === "/api/v5/admin/apps" && method === "POST") {
    const input = await body<{ name: string; companyId: string }>(request);
    if (!input.companyId) return problem(400, "companyId is required");
    if (!canManage(input.companyId))
      return problem(403, "this action requires the owner or admin role");
    const slug = input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const created: App = {
      appID: `${slug}-${id("a")}`,
      name: input.name,
      slug,
      kind: "app",
      parentAppID: "",
      enabled: true,
      archived: false,
      createdAt: nowISO(),
      ownerCompanyId: input.companyId,
      appSecret: `ditto_app_${uuid().replace(/-/g, "")}`,
    };
    apps.push(created);
    const out = graphView(created);
    delete created.appSecret;
    return json(out, 201);
  }
  if ((match = m(/^\/api\/v5\/admin\/keys\/(\d+)\/tools$/)) && method === "PATCH") {
    const input = await body<{ tools: string[] }>(request);
    for (const list of Object.values(graphKeys))
      for (const key of list) if (key.keyID === Number(match[1])) key.tools = input.tools;
    return json({ keyID: Number(match[1]), tools: input.tools });
  }
  if ((match = m(/^\/api\/v5\/admin\/apps\/([^/]+)(?:\/(.*))?$/))) {
    const appID = match[1]!;
    const rest = match[2] ?? "";
    const app = apps.find((a) => a.appID === appID);
    if (!app) return problem(404, "app not found");
    if (method !== "GET" && !canManage(app.ownerCompanyId))
      return problem(403, "this action requires the owner or admin role");
    if (rest === "" && method === "PATCH") {
      const input = await body<Json>(request);
      const touchesAccess =
        input.visibility !== undefined ||
        input.clientType !== undefined ||
        input.trusted !== undefined;
      if (touchesAccess) {
        if (
          input.visibility !== undefined &&
          !["internal", "shared", "public"].includes(String(input.visibility))
        )
          return json(
            {
              detail: "visibility must be internal, shared or public",
              code: "app_access_input",
            },
            400,
          );
        if (
          input.clientType !== undefined &&
          !["server", "public"].includes(String(input.clientType))
        )
          return json(
            {
              detail: "clientType must be server or public",
              code: "app_access_input",
            },
            400,
          );
      }
      let rationale: Record<string, string> | undefined;
      if (input.consentRationale !== undefined) {
        rationale = {};
        for (const [scope, why] of Object.entries(
          input.consentRationale as Record<string, string>,
        )) {
          if (String(why).length > 280)
            return problem(400, `consentRationale for ${scope} is longer than 280 characters`);
          if (String(why).trim()) rationale[scope] = String(why).trim();
        }
      }
      // Every check above ran before any field changed, so a rejected PATCH
      // leaves the app untouched.
      for (const key of ["name", "enabled", "archived"])
        if (input[key] !== undefined) (app as Json)[key] = input[key];
      if (touchesAccess)
        for (const key of ["visibility", "clientType", "trusted"])
          if (input[key] !== undefined) (app as Json)[key] = input[key];
      const meta = (app.metadata as Json | undefined) ?? {
        description: "",
        landingURL: "",
        appURL: "",
        xURL: "",
        youtubeURL: "",
        instagramURL: "",
        linkedinURL: "",
      };
      for (const key of Object.keys(meta)) if (input[key] !== undefined) meta[key] = input[key];
      app.metadata = meta;
      if (rationale) app.consentRationale = rationale;
      return json(graphView(app));
    }
    if (rest === "shares" && method === "GET") return json(appSharesView(app));
    if (rest === "shares" && method === "POST") {
      if (!canManage(app.ownerCompanyId))
        return problem(403, "this action requires the owner or admin role");
      if ((appAccess(app)?.visibility ?? "public") === "public")
        return json(
          {
            detail: "A public app is open to everyone, so there is nothing to share.",
            code: "app_share_public",
          },
          409,
        );
      const input = await body<{
        email?: string;
        companySlug?: string;
        acknowledgeExternal?: boolean;
      }>(request);
      const email = (input.email ?? "").trim().toLowerCase();
      const slug = (input.companySlug ?? "").trim();
      if (!email && !slug)
        return json(
          {
            detail: "Name an email or an organization handle.",
            code: "app_access_invalid",
          },
          400,
        );
      let share: MockAppShare;
      let external: boolean;
      if (email) {
        share = { subjectType: "user", subjectId: email, createdAt: nowISO() };
        external = !isMember(app.ownerCompanyId, email);
      } else {
        const company = companies.find((c) => c.slug === slug);
        if (!company)
          return json(
            {
              detail: "No Ditto account or organization matches that.",
              code: "app_share_subject_not_found",
            },
            404,
          );
        share = {
          subjectType: "company",
          subjectId: String(company.id),
          createdAt: nowISO(),
        };
        external = company.id !== app.ownerCompanyId;
      }
      if (external && !input.acknowledgeExternal)
        return json(
          {
            detail: "That account is outside your organization. Confirm to share externally.",
            code: "app_share_external_unacknowledged",
          },
          409,
        );
      const list = ((app.shares as MockAppShare[] | undefined) ?? []).filter(
        (s) => !(s.subjectType === share.subjectType && s.subjectId === share.subjectId),
      );
      app.shares = [...list, share];
      if (app.visibility === "internal") app.visibility = "shared";
      return json(appSharesView(app));
    }
    if ((match = rest.match(/^shares\/(user|company)\/([^/]+)$/)) && method === "DELETE") {
      if (!canManage(app.ownerCompanyId))
        return problem(403, "this action requires the owner or admin role");
      const [, type, subject] = match;
      const before = (app.shares as MockAppShare[] | undefined) ?? [];
      const after = before.filter(
        (s) => !(s.subjectType === type && s.subjectId === decodeURIComponent(subject!)),
      );
      if (after.length === before.length) return problem(404, "that share does not exist");
      app.shares = after;
      return new Response(null, { status: 204 });
    }
    if (rest === "endpoints" && method === "GET") {
      return json({
        endpoints: endpoints.filter((e) => e.appId === appID).map(endpointView),
        baseUrl: `${url.origin}/v1`,
        onBehalfOfHeader: "X-Ditto-On-Behalf-Of",
      });
    }
    if (rest === "endpoints" && method === "POST") {
      if (!canManage(app.ownerCompanyId))
        return problem(403, "this action requires the owner or admin role");
      const input = await body<{ endpointId: string; billing?: string }>(request);
      const endpoint = endpoints.find((e) => e.id === input.endpointId);
      if (!endpoint) return problem(404, "endpoint not found");
      if (endpoint.appId && endpoint.appId !== appID)
        return problem(400, "this endpoint already belongs to another app; detach it there first");
      const billing = input.billing || "user";
      if (billing !== "user" && billing !== "sponsor")
        return problem(400, "billing must be user or sponsor");
      endpoint.appId = appID;
      endpoint.appBilling = billing;
      return json(endpointView(endpoint), 201);
    }
    if ((match = rest.match(/^endpoints\/([^/]+)$/))) {
      const endpoint = endpoints.find((e) => e.id === match![1] && e.appId === appID);
      if (!endpoint) return problem(404, "endpoint is not attached to this app");
      if (method === "PATCH") {
        const input = await body<{ billing: string }>(request);
        if (input.billing !== "user" && input.billing !== "sponsor")
          return problem(400, "billing must be user or sponsor");
        endpoint.appBilling = input.billing;
        return json(endpointView(endpoint));
      }
      if (method === "DELETE") {
        delete endpoint.appId;
        delete endpoint.appBilling;
        return new Response(null, { status: 204 });
      }
    }
    if (rest === "" && method === "DELETE") {
      apps.splice(apps.indexOf(app), 1);
      return json({ ok: true, appID });
    }
    if (rest === "slug" && method === "PATCH") {
      const input = await body<{ slug: string }>(request);
      app.slug = input.slug;
      return json({ appID, slug: app.slug });
    }
    if (rest === "graph-key" && method === "POST") {
      const input = await body<{ name?: string; tools?: string[] }>(request);
      const key = {
        keyID: 4000 + next(),
        name: input.name ?? "",
        tools: input.tools ?? [],
        createdAt: nowISO(),
      };
      (graphKeys[appID] ??= []).push(key);
      return json(
        {
          ...key,
          apiKey: `ditto_kg_${uuid().replace(/-/g, "")}`,
          appID,
          alias: app.slug,
          kgID: `app_${appID}_uid-pat`,
        },
        201,
      );
    }
    if (rest === "graph-keys" && method === "GET") return json({ keys: graphKeys[appID] ?? [] });
    if ((match = rest.match(/^graph-keys\/(\d+)$/)) && method === "DELETE") {
      graphKeys[appID] = (graphKeys[appID] ?? []).filter((k) => k.keyID !== Number(match![1]));
      return json({ ok: true, keyID: Number(match[1]) });
    }
    if ((match = rest.match(/^graph-keys\/(\d+)\/threads$/))) {
      const key = `${appID}:${match[1]}`;
      if (method === "GET")
        return json({
          threads: keyThreads[key] ?? [
            {
              threadId: "thr-docs",
              label: "docs",
              canRead: true,
              canWrite: true,
            },
          ],
        });
      const input = await body<{ read: string[]; write: string[] }>(request);
      const names = new Set([...input.read, ...input.write]);
      keyThreads[key] = Array.from(names).map((name) => ({
        threadId: `thr-${name}`,
        label: name,
        canRead: input.read.includes(name),
        canWrite: input.write.includes(name),
      }));
      return json({ threads: keyThreads[key] });
    }
    if (rest === "transfer" && method === "GET") {
      return json({ transfer: pendingTransfers[appID] ?? null });
    }
    if (rest === "transfer" && method === "POST") {
      const input = await body<{
        target?: string;
        targetCompanyId?: string;
        targetCompanySlug?: string;
      }>(request);
      if (input.targetCompanyId || input.targetCompanySlug) {
        const target = input.targetCompanyId
          ? company(input.targetCompanyId)
          : companies.find((c) => c.slug === input.targetCompanySlug);
        if (!target) return problem(404, "target company not found");
        const transferId = 7000 + next();
        incomingTransfers.push({
          transferId,
          appID,
          graphName: app.name,
          fromUsername: "pat",
          fromEmail: user.email,
          targetType: "company",
          companyName: target.name,
          createdAt: nowISO(),
          expiresAt: new Date(Date.parse(nowISO()) + 7 * 86_400_000).toISOString(),
        });
        pendingTransfers[appID] = {
          transferId,
          appID,
          targetType: "company",
          targetUsername: "",
          targetEmail: "",
          companyName: target.name,
          companySlug: target.slug,
          createdAt: nowISO(),
          expiresAt: new Date(Date.parse(nowISO()) + 7 * 86_400_000).toISOString(),
        };
        return json({
          ok: true,
          transferId,
          appID,
          targetType: "company",
          companyName: target.name,
          expiresAt: new Date(Date.parse(nowISO()) + 7 * 86_400_000).toISOString(),
        });
      }
      const raw = (input.target ?? "").trim().replace(/^@/, "");
      const isEmail = raw.includes("@");
      const known = [...Object.values(members).flat(), ...people].find((p) =>
        isEmail
          ? String(p.email).toLowerCase() === raw.toLowerCase()
          : String(p.handle).toLowerCase() === raw.toLowerCase(),
      );
      if (!known)
        return problem(
          400,
          isEmail ? "no Ditto user with that email" : "no Ditto user with that username",
        );
      if (known.userUid === user.userID) return problem(400, "you already own this Ditto");
      pendingTransfers[appID] = {
        transferId: 7000 + next(),
        appID,
        targetType: "user",
        targetUsername: known.handle,
        targetEmail: known.email,
        companyName: "",
        companySlug: "",
        createdAt: nowISO(),
        expiresAt: new Date(Date.parse(nowISO()) + 7 * 86_400_000).toISOString(),
      };
      return json({
        ok: true,
        transferId: pendingTransfers[appID]!.transferId,
        appID,
        targetUsername: known.handle,
        targetType: "user",
        expiresAt: pendingTransfers[appID]!.expiresAt,
      });
    }
    if (rest === "transfer/cancel" && method === "POST") {
      delete pendingTransfers[appID];
      return json({ ok: true, appID });
    }
    if (rest === "keys" && method === "GET") return json({ keys: adminKeys[appID] ?? [] });
    if (rest === "keys" && method === "POST") {
      const input = await body<{ name: string; scopes: string[] }>(request);
      const key = {
        id: 9000 + next(),
        name: input.name,
        scopes: input.scopes,
        createdAt: nowISO(),
        lastUsedAt: null,
        revokedAt: null,
        revoked: false,
      };
      (adminKeys[appID] ??= []).push(key);
      return json({ ...key, key: `ditto_adm_${uuid().replace(/-/g, "")}` }, 201);
    }
    if ((match = rest.match(/^keys\/(\d+)$/)) && method === "PATCH") {
      const key = (adminKeys[appID] ?? []).find((k) => k.id === Number(match![1]));
      if (!key) return problem(404, "key not found");
      const input = await body<{ name?: string; scopes?: string[] }>(request);
      if (input.name !== undefined) key.name = input.name;
      if (input.scopes !== undefined) key.scopes = input.scopes;
      return json(key);
    }
    if ((match = rest.match(/^keys\/(\d+)\/revoke$/)) && method === "POST") {
      const key = (adminKeys[appID] ?? []).find((k) => k.id === Number(match![1]));
      if (key) {
        key.revoked = true;
        key.revokedAt = nowISO();
      }
      return json({ id: Number(match[1]), revoked: true });
    }
    if (rest === "publish-request" && method === "GET")
      return json(
        publishRequests[appID] ?? {
          appId: appID,
          name: app.name,
          tagline: "",
          description: "",
          iconUrl: "",
          status: "",
          reviewNotes: "",
          requestedAt: "",
          reviewedAt: null,
        },
      );
    if (rest === "publish-request" && method === "POST") {
      const input = await body<Json>(request);
      publishRequests[appID] = {
        appId: appID,
        name: input.name ?? app.name,
        tagline: input.tagline ?? "",
        description: input.description ?? "",
        iconUrl: input.iconURL ?? "",
        status: "pending",
        reviewNotes: "",
        requestedAt: nowISO(),
        reviewedAt: null,
      };
      return json(publishRequests[appID]);
    }
    if (rest === "icon" && method === "POST")
      return json({
        iconURL: "https://cdn.heyditto.ai/composio/google-calendar.png",
      });
    if (rest === "tryout-link" && method === "GET")
      return json({
        tryoutLink: tryoutLinks[appID] ?? {
          appID,
          token: "",
          acceptURL: "",
          enabled: false,
          requestedScopes: ["memories:read:app"],
          scopesLocked: false,
          createdAt: "",
          rotatedAt: null,
        },
      });
    if (rest === "tryout-link" && method === "PUT") {
      const input = await body<{
        enabled: boolean;
        requestedScopes: string[];
        rotate?: boolean;
      }>(request);
      const token =
        input.rotate || !tryoutLinks[appID]?.token
          ? id("try")
          : (tryoutLinks[appID]!.token as string);
      tryoutLinks[appID] = {
        appID,
        token,
        acceptURL: `https://app.heyditto.ai/tryout/${token}`,
        enabled: input.enabled,
        requestedScopes: Array.from(new Set(["memories:read:app", ...input.requestedScopes])),
        scopesLocked: false,
        createdAt: tryoutLinks[appID]?.createdAt ?? nowISO(),
        rotatedAt: input.rotate ? nowISO() : (tryoutLinks[appID]?.rotatedAt ?? null),
      };
      return json({ tryoutLink: tryoutLinks[appID] });
    }
    if (rest === "rotate-secret" && method === "POST")
      return json({ appSecret: `ditto_app_${uuid().replace(/-/g, "")}` });
    if (rest === "verify-callback-origin" && method === "POST")
      return json({ status: "pending", challenge: "ditto-verify-" + id("c") });
    if (rest === "provision" && method === "POST") return json({ ok: true });
    return problem(404, `no mock for ${method} ${path}`);
  }

  if (path === "/api/v5/knowledge-graphs" && method === "GET") {
    return json({
      knowledgeGraphs: [
        {
          kgID: `user_memories_${user.userID}`,
          name: "Main space",
          isMain: true,
          canWrite: true,
        },
        ...apps
          .filter((a) => !a.archived)
          .map((a) => {
            const org = company(a.ownerCompanyId || "");
            return {
              kgID: `app_${a.appID}_uid-pat`,
              name: a.name,
              isMain: false,
              companyID: a.ownerCompanyId,
              companyName: org?.name,
              canWrite: !org || org.role !== "viewer",
            };
          }),
      ],
    });
  }

  // --- inference ---
  if (path === "/api/v5/inference/harness-prompts") {
    return json({
      harnesses: PROMPT_HARNESSES.map((h) => ({
        harness: h,
        version: PROMPT_BASELINES[h].version,
        source: PROMPT_BASELINES[h].source,
        prompt: PROMPT_BASELINES[h].prompt,
        chars: PROMPT_BASELINES[h].prompt.length,
      })),
    });
  }
  if (path === "/api/v5/inference/endpoints" && method === "GET") {
    const companyId = url.searchParams.get("company") ?? "";
    if (companyId && !company(companyId)) return problem(404, "company not found");
    if (url.searchParams.get("archived") === "true") {
      // As the backend: personal lists the archived endpoints the caller
      // created; an organization lists its archived endpoints the caller can
      // manage. limit/used stay the live slot numbers.
      const archived = archivedEndpoints.filter((e) =>
        companyId
          ? e.companyId === companyId && (canManage(companyId) || endpointRights(e)?.manage)
          : !e.companyId && e.createdByUid === user.userID,
      );
      return json({
        baseUrl: `${url.origin}/v1`,
        endpoints: archived.map(endpointView),
        limit: 10,
        used: endpoints.length,
      });
    }
    const list = endpoints
      .filter((e) =>
        companyId ? e.companyId === companyId : e.companyId || e.createdByUid === user.userID,
      )
      .map(endpointView)
      .filter((e) => !e.access || e.access.use);
    return json({
      baseUrl: `${url.origin}/v1`,
      endpoints: list,
      limit: 10,
      used: endpoints.length,
    });
  }
  if (path === "/api/v5/inference/endpoints" && method === "POST") {
    const input = await body<Json>(request);
    if (input.providerOptions !== undefined && !isJsonObject(input.providerOptions))
      return problem(400, "providerOptions must be a JSON object");
    if (input.companyId && !canManage(String(input.companyId)))
      return problem(403, "this action requires the owner or admin role");
    if (endpoints.length >= 10) return problem(402, "inference endpoint limit reached");
    const n = endpoints.length + 1;
    const slug = String(input.slug || `endpoint-${n}`);
    if (endpoints.some((e) => e.slug === slug))
      return problem(409, "an endpoint with this slug already exists");
    // As the backend does: the typed field wins, else the bag's option; both
    // are validated, and the bag is kept in step with the typed field.
    const createOptions =
      input.providerOptions &&
      typeof input.providerOptions === "object" &&
      !Array.isArray(input.providerOptions)
        ? { ...(input.providerOptions as Record<string, unknown>) }
        : {};
    const ceiling = normalizeReasoningCeiling(
      input.reasoningCeiling !== undefined
        ? input.reasoningCeiling
        : createOptions.ditto_reasoning_ceiling,
    );
    if (ceiling === null)
      return problem(400, "reasoningCeiling must be one of low, medium, high, xhigh, or empty");
    if (ceiling) createOptions.ditto_reasoning_ceiling = ceiling;
    else delete createOptions.ditto_reasoning_ceiling;
    const created: Endpoint = {
      id: uuid(),
      companyId: String(input.companyId ?? ""),
      slug,
      name: String(input.name || `Endpoint ${n}`),
      model: String(input.model || "openai/gpt-5.6-luna"),
      kgId: String(input.kgId ?? ""),
      systemPrompt: String(input.systemPrompt ?? ""),
      streamGranularity: "tool",
      spendPeriod: String(input.spendPeriod ?? "monthly"),
      spendLimitTokens:
        typeof input.spendLimitTokens === "number" && input.spendLimitTokens > 0
          ? input.spendLimitTokens
          : null,
      spentTokens: 0,
      tools: Array.isArray(input.tools) ? (input.tools as string[]) : [],
      aliases: {},
      modelRoutes: {},
      kindRoutes: {
        aside: "z-ai/glm-5.3-flash",
        probe: "z-ai/glm-5.3-flash",
        compaction: "anthropic/claude-sonnet-5",
      },
      subagentRoutes: {},
      modelMode: "default",
      billingMode: String(input.billingMode ?? "ditto"),
      routingMode: String(input.routingMode ?? "cheap"),
      requiredConnections: [],
      optionalConnections: [],
      createdByUid: user.userID,
      status: "active",
      activation: null,
      accessPolicy: input.companyId
        ? {
            mintKeys: "members",
            useKeys: "members",
            manage: "managers",
            selected: 0,
          }
        : null,
      providerOptions: createOptions as Json,
      reasoningCeiling: ceiling,
      contextCompaction: String(input.contextCompaction ?? "balanced"),
      speculativeCompaction: String(input.speculativeCompaction ?? "snapshot"),
      memoryDepth: 5,
      maxToolRounds: 8,
      codeMode: typeof input.codeMode === "boolean" ? input.codeMode : false,
      recallEnabled: typeof input.recallEnabled === "boolean" ? input.recallEnabled : true,
      recordEnabled: typeof input.recordEnabled === "boolean" ? input.recordEnabled : true,
      recordTrace: typeof input.recordTrace === "boolean" ? input.recordTrace : false,
      recordAttachments:
        typeof input.recordAttachments === "boolean" ? input.recordAttachments : true,
      createdAt: nowISO(),
      updatedAt: nowISO(),
    };
    endpoints.push(created);
    return json(endpointView(created), 201);
  }
  if ((match = m(/^\/api\/v5\/inference\/endpoints\/([^/]+)\/unarchive$/)) && method === "POST") {
    const archived = archivedEndpoints.find((e) => e.id === match![1]);
    const manages = (e: Endpoint) =>
      e.companyId
        ? canManage(e.companyId) || Boolean(endpointRights(e)?.manage)
        : e.createdByUid === user.userID;
    if (!archived || !manages(archived)) return problem(404, "inference endpoint not found");
    if (endpoints.some((e) => e.slug === archived.slug))
      return json(
        {
          detail: "a live endpoint already uses this slug; archive or rename it, then try again",
          code: "endpoint_slug_taken",
        },
        409,
      );
    if (endpoints.length >= 10) return problem(402, "inference endpoint limit reached");
    archivedEndpoints.splice(archivedEndpoints.indexOf(archived), 1);
    delete archived.archivedAt;
    archived.updatedAt = nowISO();
    endpoints.push(archived);
    return json(endpointView(archived));
  }
  if ((match = m(/^\/api\/v5\/inference\/endpoints\/([^/]+)(?:\/(.*))?$/))) {
    const endpoint = endpoints.find((e) => e.id === match![1]);
    if (!endpoint || (!endpoint.companyId && endpoint.createdByUid !== user.userID))
      return problem(404, "inference endpoint not found");
    const rest = match[2] ?? "";
    if (rest === "agents") {
      const targetFor = (agent: Json) => ({
        agentId: String(agent.id),
        kgId: String(agent.kgId || `user_memories_${user.userID}`),
      });
      const linked = () =>
        chatAgents.flatMap((agent) =>
          (connections[String(agent.id)] ?? [])
            .filter(
              (connection) =>
                connection.kind === "inference_endpoint" && connection.refId === endpoint.id,
            )
            .map((connection) => ({ agent, connection })),
        );
      const view = () => ({
        writeAgent: linked().find((row) => row.connection.isWriteOwner)?.agent
          ? targetFor(linked().find((row) => row.connection.isWriteOwner)!.agent)
          : null,
        readScope: endpoint.agentScope === "agents" ? "agents" : "legacy",
        readAgents: linked()
          .filter((row) => row.connection.isReadSource)
          .map((row) => targetFor(row.agent)),
      });
      if (method === "GET") return json(view());
      if (method === "PUT") {
        if (endpoint.companyId && !canManage(endpoint.companyId))
          return problem(403, "manage access required");
        const input = await body<{
          writeAgent?: { agentId: string; kgId: string };
          readAgents?: Array<{ agentId: string; kgId: string }>;
        }>(request);
        if (!input.writeAgent || !Array.isArray(input.readAgents))
          return problem(400, "one writer and a reader list are required");
        const find = (target: { agentId: string; kgId: string }) =>
          chatAgents.find(
            (agent) => agent.id === target.agentId && targetFor(agent).kgId === target.kgId,
          );
        const writer = find(input.writeAgent);
        if (!writer || input.readAgents.some((target) => !find(target)))
          return problem(400, "Ditto unavailable in this space");
        const current = view().writeAgent;
        if (current && current.agentId !== input.writeAgent.agentId)
          return problem(409, "audited transfer required before changing the owning Ditto");
        if (!current && (sessions[endpoint.id] ?? []).length > 0)
          return problem(409, "audit recorded sessions before assigning the owning Ditto");
        for (const row of linked()) {
          row.connection.isWriteOwner = false;
          row.connection.isReadSource = false;
        }
        const ensureLink = (agent: Json) => {
          const key = String(agent.id);
          const rows = (connections[key] ??= []);
          let link = rows.find(
            (row) => row.kind === "inference_endpoint" && row.refId === endpoint.id,
          );
          if (!link) {
            link = {
              id: uuid(),
              agentId: key,
              kind: "inference_endpoint",
              refId: endpoint.id,
            };
            rows.push(link);
          }
          return link;
        };
        ensureLink(writer).isWriteOwner = true;
        for (const reader of input.readAgents) ensureLink(find(reader)!).isReadSource = true;
        endpoint.agentScope = "agents";
        return json(view());
      }
    }
    if (rest === "" && method === "PATCH") {
      // As the backend: every change to an organization's endpoint needs manage
      // access (an owner or admin, or a manage grant on the endpoint).
      // Fail closed: an organization endpoint without a policy still needs it.
      if (endpoint.companyId && !endpointRights(endpoint)?.manage)
        return problem(403, "changing this endpoint requires manage access");
      const input = await body<Json>(request);
      if (
        endpoint.companyId &&
        !canManage(endpoint.companyId) &&
        (input.toolApprovalMode !== undefined ||
          input.clientApprovals !== undefined ||
          input.requiredConnections !== undefined ||
          input.optionalConnections !== undefined)
      )
        return problem(403, "organization policy requires the owner or admin role");
      if (input.providerOptions !== undefined && !isJsonObject(input.providerOptions))
        return problem(400, "providerOptions must be a JSON object");
      if (
        input.companyId !== undefined &&
        input.companyId !== "" &&
        !canManage(String(input.companyId))
      )
        return problem(403, "this action requires the owner or admin role");
      if (input.spendLimitTokens !== undefined) {
        input.spendLimitTokens =
          Number(input.spendLimitTokens) > 0 ? Number(input.spendLimitTokens) : null;
      }
      if (input.requiredConnections !== undefined && !Array.isArray(input.requiredConnections))
        return problem(400, "requiredConnections must be an array of app slugs");
      if (input.requiredConnections !== undefined) {
        // Organization policy, like the approval mode: an endpoint-level
        // manage grant does not change it.
        if (endpoint.companyId && !canManage(String(endpoint.companyId)))
          return problem(
            403,
            "changing the tool approval policy or required connections requires the owner or admin role in this organization",
          );
        const apps = [
          ...new Set(
            (input.requiredConnections as string[])
              .map((app) => String(app).trim().toLowerCase())
              .filter(Boolean),
          ),
        ];
        const bad = apps.find((app) => app.length > 64 || !/^[a-z0-9]+(_[a-z0-9]+)*$/.test(app));
        if (bad) return problem(400, `requiredConnections: "${bad}" is not an app slug`);
        if (apps.length > 20) return problem(400, "requiredConnections: at most 20 apps");
        input.requiredConnections = apps.sort();
      }
      if (input.optionalConnections !== undefined && !Array.isArray(input.optionalConnections))
        return problem(400, "optionalConnections must be an array of app slugs");
      if (input.optionalConnections !== undefined) {
        // Same authority as requiredConnections: dropping an app hands it back
        // to the shared connection for every member.
        if (endpoint.companyId && !canManage(String(endpoint.companyId)))
          return problem(
            403,
            "changing the tool approval policy or member connections requires the owner or admin role in this organization",
          );
        const apps = [
          ...new Set(
            (input.optionalConnections as string[])
              .map((app) => String(app).trim().toLowerCase())
              .filter(Boolean),
          ),
        ];
        const bad = apps.find((app) => app.length > 64 || !/^[a-z0-9]+(_[a-z0-9]+)*$/.test(app));
        if (bad) return problem(400, `optionalConnections: "${bad}" is not an app slug`);
        if (apps.length > 20) return problem(400, "optionalConnections: at most 20 apps");
        input.optionalConnections = apps.sort();
      }
      if (input.requiredConnections !== undefined || input.optionalConnections !== undefined) {
        // As the backend: an app in both lists is required (required wins).
        const required = (input.requiredConnections ??
          endpoint.requiredConnections ??
          []) as string[];
        const optional = (input.optionalConnections ??
          endpoint.optionalConnections ??
          []) as string[];
        input.optionalConnections = optional.filter((app) => !required.includes(app));
      }
      if (input.providerKeyIds !== undefined) {
        // As the backend: trimmed, lowercased, de-duplicated, sorted; each a
        // key id. Ownership is not checked, because routing only ever looks
        // ids up among the owner's own keys.
        if (!Array.isArray(input.providerKeyIds))
          return problem(400, "providerKeyIds: must be an array of key ids");
        const ids = [
          ...new Set(
            (input.providerKeyIds as unknown[])
              .map((id) => String(id).trim().toLowerCase())
              .filter(Boolean),
          ),
        ];
        const bad = ids.find(
          (id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id),
        );
        if (bad) return problem(400, `providerKeyIds: "${bad}" is not a key id`);
        input.providerKeyIds = ids.sort();
      }
      // Private settings are admitted only in the dedicated synthetic pilot.
      // A generic provider-options save preserves the pool when it is omitted.
      delete input.privateUpstreamRoutingAllowed;
      delete input.privateImpalaReviewAllowed;
      if (input.privateUpstreamRouting !== undefined) {
        const requested = input.providerOptions;
        if (
          requested !== undefined &&
          (!requested || typeof requested !== "object" || Array.isArray(requested))
        )
          return problem(400, "providerOptions must be an object");
        if (
          requested &&
          typeof requested === "object" &&
          !Array.isArray(requested) &&
          PRIVATE_ROUTING_OPTION in requested
        )
          return problem(400, "choose one private routing policy field");
        const current = (endpoint.providerOptions ?? {}) as Record<string, unknown>;
        input.providerOptions = {
          ...((requested ?? current) as Record<string, unknown>),
          [PRIVATE_ROUTING_OPTION]: input.privateUpstreamRouting,
        };
        delete input.privateUpstreamRouting;
      }
      if (
        input.providerOptions &&
        typeof input.providerOptions === "object" &&
        !Array.isArray(input.providerOptions)
      ) {
        const options = input.providerOptions as Record<string, unknown>;
        const oldOptions = (endpoint.providerOptions ?? {}) as Record<string, unknown>;
        const pool = options[PRIVATE_ROUTING_OPTION];
        if (pool !== undefined) {
          if (endpoint.privateUpstreamRoutingAllowed !== true)
            return problem(403, "private routing unavailable");
          if (
            !pool ||
            typeof pool !== "object" ||
            typeof (pool as PrivateUpstreamPolicy).enabled !== "boolean" ||
            !Array.isArray((pool as PrivateUpstreamPolicy).routes)
          )
            return problem(400, "private routing must contain upstream routes");
          const policy = pool as PrivateUpstreamPolicy;
          if (policy.enabled && (input.billingMode ?? endpoint.billingMode) !== "byok")
            return problem(400, "private routing requires full BYOK");
          const selected = (input.providerKeyIds ?? endpoint.providerKeyIds ?? []) as string[];
          const vault = endpoint.companyId ? (companyKeys[endpoint.companyId] ?? []) : personalKeys;
          const allowed = new Set(
            vault
              .filter(
                (key) =>
                  key.enabled && (selected.length === 0 || selected.includes(String(key.id))),
              )
              .map((key) => `key:${key.id}`),
          );
          if (endpoint.privateImpalaReviewAllowed === true) allowed.add("source:impala-review");
          const issue = privateRoutingError(policy, allowed);
          if (issue) return problem(400, issue);
        } else if (oldOptions[PRIVATE_ROUTING_OPTION] !== undefined) {
          options[PRIVATE_ROUTING_OPTION] = oldOptions[PRIVATE_ROUTING_OPTION];
        }
      }
      // Mirrors backend DITTO-2789: the typed field wins, else a bag that names
      // the option decides, else the stored ceiling stays. It is a team's cost
      // policy, so an endpoint manage grant cannot change it either way, and
      // "max" is no ceiling, spelled "".
      const bag =
        input.providerOptions &&
        typeof input.providerOptions === "object" &&
        !Array.isArray(input.providerOptions)
          ? (input.providerOptions as Record<string, unknown>)
          : undefined;
      const stored = (endpoint.reasoningCeiling as string | undefined) ?? "";
      const requested =
        input.reasoningCeiling !== undefined
          ? input.reasoningCeiling
          : bag && "ditto_reasoning_ceiling" in bag
            ? bag.ditto_reasoning_ceiling
            : undefined;
      if (requested !== undefined) {
        const ceiling = normalizeReasoningCeiling(requested);
        if (ceiling === null)
          return problem(400, "reasoningCeiling must be one of low, medium, high, xhigh, or empty");
        if (ceiling !== stored && endpoint.companyId && !canManage(String(endpoint.companyId)))
          return problem(
            403,
            "changing the reasoning ceiling requires the owner or admin role in this organization",
          );
        input.reasoningCeiling = ceiling;
      }
      if (bag || requested !== undefined) {
        // The backend stores the ceiling in the options bag, so keep the two
        // in step whichever path set it.
        const options = bag ?? {
          ...((endpoint.providerOptions ?? {}) as Record<string, unknown>),
        };
        const ceiling = (input.reasoningCeiling as string | undefined) ?? stored;
        if (ceiling) options.ditto_reasoning_ceiling = ceiling;
        else delete options.ditto_reasoning_ceiling;
        input.providerOptions = options as Json;
      }
      const beforeOptions = endpoint.providerOptions;
      Object.assign(endpoint, input, { updatedAt: nowISO() });
      await recordPromptChanges(
        promptRevisions,
        endpoint.id,
        beforeOptions,
        endpoint.providerOptions,
        user.userID,
        request.headers.get("X-Ditto-Surface") ?? "api",
      );
      return json(endpointView(endpoint));
    }
    if (rest === "" && method === "DELETE") {
      // Archives, as the backend does: the endpoint leaves the live list and
      // frees its slug and slot; its keys, sessions and traces stay with it.
      // Same rule as the archived list and unarchive: an org owner/admin, or
      // anyone the endpoint's own policy grants manage.
      if (
        endpoint.companyId &&
        !(canManage(endpoint.companyId) || endpointRights(endpoint)?.manage)
      )
        return problem(403, "archiving this endpoint requires manage access");
      endpoints.splice(endpoints.indexOf(endpoint), 1);
      endpoint.archivedAt = nowISO();
      archivedEndpoints.push(endpoint);
      return json(undefined, 204);
    }
    if (rest === "private-routing/probe" && method === "POST") {
      if (endpoint.privateUpstreamRoutingAllowed !== true) return problem(404, "not found");
      if (endpoint.billingMode !== "byok") return problem(400, "full BYOK is required");
      const input = await body<{ keyId?: string; requests?: number; concurrency?: number }>(
        request,
      );
      const count = input.requests ?? 3;
      const concurrency = input.concurrency ?? 1;
      if (
        !Number.isInteger(count) ||
        count < 1 ||
        count > 3 ||
        !Number.isInteger(concurrency) ||
        concurrency < 1 ||
        concurrency > 2 ||
        concurrency > count
      )
        return problem(400, "choose up to three requests and one or two concurrent requests");
      const key = (endpointKeys[endpoint.id] ?? []).find(
        (candidate) => candidate.id === input.keyId,
      );
      if (
        !key ||
        key.revokedAt ||
        key.sessionId ||
        (key.expiresAt && Date.parse(String(key.expiresAt)) <= Date.parse(nowISO()))
      )
        return problem(400, "choose an active endpoint key");
      return json({
        startedAt: nowISO(),
        elapsedMs: 1250,
        calls: Array.from({ length: count }, () => ({
          status: 200,
          provider: "custom_openai",
          latencyMs: 400,
          ttftMs: 100,
          inputTokens: 12,
          outputTokens: 1,
          cachedInputTokens: null,
          receiptCostUsd: null,
          complete: true,
        })),
      });
    }
    if (endpoint.companyId && (rest === "keys" || /^keys\/[^/]+$/.test(rest))) {
      const rights = endpointRights(endpoint);
      const allowed =
        method === "GET" ? rights?.use : method === "POST" ? rights?.mint : rights?.manage;
      if (!allowed) return problem(404, "inference endpoint not found");
    }
    if (rest === "keys" && method === "GET") return json({ keys: endpointKeys[endpoint.id] ?? [] });
    if (rest === "keys" && method === "POST") {
      const input = await body<{
        name?: string;
        expiresIn?: string;
        spendLimitTokens?: number;
        spendPeriod?: string;
        serviceAccountId?: string;
      }>(request);
      const runAs = input.serviceAccountId
        ? serviceAccounts.find((a) => a.id === input.serviceAccountId)
        : undefined;
      if (input.serviceAccountId && !runAs) return problem(404, "service account not found");
      if (runAs) runAs.liveKeys = ((runAs.liveKeys as number) ?? 0) + 1;
      const secret = `ditto_inf_${uuid().replace(/-/g, "")}`;
      const key = {
        id: uuid(),
        endpointId: endpoint.id,
        serviceAccountId: runAs ? (runAs.id as string) : "",
        serviceAccountName: runAs ? (runAs.name as string) : "",
        name: input.name ?? "",
        // The hint is the secret's own last four characters, as the backend
        // derives it: a hint from a second id named a key nobody was handed.
        keyHint: secret.slice(-4),
        key: secret,
        spendPeriod: input.spendPeriod ?? "never",
        spendLimitTokens: input.spendLimitTokens ?? null,
        spentTokens: 0,
        createdAt: nowISO(),
        expiresAt:
          input.expiresIn && input.expiresIn !== "never"
            ? new Date(Date.parse(nowISO()) + 30 * 86_400_000).toISOString()
            : null,
        lastUsedAt: null,
        revokedAt: null,
      };
      (endpointKeys[endpoint.id] ??= []).push({ ...key, key: undefined });
      return json(key, 201);
    }
    if ((match = rest.match(/^keys\/([^/]+)$/)) && method === "DELETE") {
      const key = (endpointKeys[endpoint.id] ?? []).find((k) => k.id === match![1]);
      if (key) key.revokedAt = nowISO();
      return json(undefined, 204);
    }
    // The endpoint's OWN catalog. An org endpoint reaches the organization's
    // connections, so this deliberately differs from /api/v5/inference/tools,
    // which answers for the signed-in caller.
    if (rest === "tools" && method === "GET") {
      const orgTools = endpoint.companyId
        ? (mcpConnections[endpoint.companyId] ?? [])
            .filter((c) => (c as { enabled: boolean }).enabled)
            .flatMap((connection) => {
              const c = connection as {
                name: string;
                prefix: string;
                id: string;
              };
              return [
                {
                  name: `${c.prefix}__search_issues`,
                  title: "Search issues",
                  description: `Search issues on ${c.name}`,
                  kind: "read",
                  group: `mcp: ${c.name}`,
                  enabled: true,
                  requiresApproval: false,
                  mcpServerId: c.id,
                  tier: "read",
                  tierSource: "annotations",
                },
                {
                  name: `${c.prefix}__delete_issue`,
                  title: "Delete issue",
                  description: `Delete an issue on ${c.name}`,
                  kind: "write",
                  group: `mcp: ${c.name}`,
                  enabled: true,
                  requiresApproval: true,
                  mcpServerId: c.id,
                  // The server said so, which is the case an operator should be
                  // able to distinguish from Ditto guessing at a name.
                  tier: "gated",
                  tierSource: "annotations",
                },
              ];
            })
        : [];
      return json({
        // Labelled the way the backend labels them: whose account each tool
        // acts through. Only the organization's own servers are shared.
        tools: [
          // A personal server is never shared, whatever its prefix: only the
          // organization's own servers are matched against its prefixes.
          ...[...mcpTools, ...appCatalogTools].map((tool) =>
            withConnection(tool as { name: string; group: string; appId?: string }, new Set()),
          ),
          ...orgTools.map((tool) =>
            withConnection(
              tool as { name: string; group: string; appId?: string },
              new Set(
                endpoint.companyId
                  ? (mcpConnections[endpoint.companyId] ?? [])
                      .filter((c) => (c as { enabled: boolean }).enabled)
                      .map((c) => String((c as { prefix: string }).prefix).toLowerCase())
                  : [],
              ),
            ),
          ),
        ],
        selected: endpoint.tools ?? [],
        toolApprovalMode: endpoint.toolApprovalMode ?? "off",
        autoApproveTools: endpoint.autoApproveTools ?? [],
      });
    }
    // The signed-in person's own status for each app the endpoint requires.
    if (rest === "connections" && method === "GET") {
      const required = (endpoint.requiredConnections as string[] | undefined) ?? [];
      const optional = (endpoint.optionalConnections as string[] | undefined) ?? [];
      const row = (app: string, isRequired: boolean) => ({
        app,
        name: MOCK_APP_NAMES[app] ?? app,
        connectUrl: `https://heyditto.ai/settings/apps?connect=${encodeURIComponent(app)}`,
        connected: MOCK_CONNECTED_APPS.includes(app),
        required: isRequired,
      });
      return json({
        connections: [
          ...required.map((app) => row(app, true)),
          ...optional.map((app) => row(app, false)),
        ],
        known: true,
      });
    }
    if (rest === "access" && method === "GET") {
      if (!endpointRights(endpoint)?.use && endpoint.companyId)
        return problem(404, "inference endpoint not found");
      return json(accessView(endpoint));
    }
    if (rest.startsWith("access") && method !== "GET") {
      if (!endpoint.companyId)
        return problem(
          400,
          "access controls apply to organization endpoints; move this endpoint into an organization first",
        );
      if (!endpointRights(endpoint)?.manage)
        return problem(403, "this action requires the owner or admin role");
    }
    if (rest === "access" && method === "PUT") {
      const input = await body<Json>(request);
      const policy = { ...accessPolicyOf(endpoint) };
      for (const field of ["useKeys", "mintKeys", "manage"] as const) {
        const value = input[field];
        if (value === undefined) continue;
        const allowed = field === "manage" ? ["managers", "selected"] : ["members", "selected"];
        if (!allowed.includes(String(value)))
          return problem(
            400,
            `useKeys and mintKeys must be "members" or "selected"; manage must be "managers" or "selected"`,
          );
        policy[field] = value;
      }
      endpoint.accessPolicy = policy;
      endpoint.updatedAt = nowISO();
      return json(accessView(endpoint));
    }
    if (
      (rest === "access/members" && method === "POST") ||
      (method === "DELETE" && (match = rest.match(/^access\/members\/([^/]+)$/)))
    ) {
      const memberUid = method === "DELETE" ? match?.[1] : undefined;
      if (method === "DELETE") {
        const list = grants(endpoint);
        const index = list.findIndex((g) => g.memberUid === memberUid);
        if (index >= 0) list.splice(index, 1);
        return json(accessView(endpoint));
      }
      const input = await body<Json>(request);
      const access = String(input.access ?? "use");
      if (!["use", "mint", "manage"].includes(access))
        return problem(400, `access must be "use", "mint" or "manage"`);
      const roster = members[endpoint.companyId] ?? [];
      const handle = String(input.handle ?? "").replace(/^@/, "");
      const email = String(input.email ?? "").toLowerCase();
      const uid = memberUid ?? String(input.uid ?? "");
      const person = roster.find(
        (m) =>
          m.status === "active" &&
          ((uid && m.userUid === uid) ||
            (handle && String(m.handle).toLowerCase() === handle.toLowerCase()) ||
            (email && String(m.email).toLowerCase() === email)),
      );
      if (!person)
        return problem(
          400,
          "that person is not an active member of this organization; invite them first",
        );
      const existing = grants(endpoint).find((g) => g.memberUid === person.userUid);
      if (existing) {
        Object.assign(existing, {
          access,
          grantedByUid: user.userID,
          updatedAt: nowISO(),
        });
      } else {
        grants(endpoint).push({
          memberUid: person.userUid,
          email: person.email,
          name: person.name,
          handle: person.handle,
          role: person.role,
          access,
          grantedByUid: user.userID,
          createdAt: nowISO(),
          updatedAt: nowISO(),
        });
      }
      return json(accessView(endpoint));
    }
    if (rest === "prompt-revisions" && method === "GET") {
      const harness = url.searchParams.get("harness") ?? "";
      if (!PROMPT_HARNESSES.includes(harness as PromptHarness))
        return problem(400, "harness must be codex or claude");
      const key = `${endpoint.id}:${harness}`;
      const chain = (promptRevisions[key] ?? []) as unknown as PromptRevision[];
      const check = await verifyPromptChain(endpoint.id, chain);
      const policy = promptPolicyOf(endpoint.providerOptions, harness as PromptHarness);
      return json({
        harness,
        revisions: [...chain].reverse(),
        ...check,
        current: {
          ...policy,
          baselineVersion: PROMPT_BASELINES[harness as PromptHarness].version,
        },
      });
    }
    if (rest === "prompt-revisions/revert" && method === "POST") {
      const input = await body<{ harness?: string; seq?: number }>(request);
      const harness = input.harness ?? "";
      if (!PROMPT_HARNESSES.includes(harness as PromptHarness))
        return problem(400, "harness must be codex or claude");
      const key = `${endpoint.id}:${harness}`;
      const chain = (promptRevisions[key] ?? []) as unknown as PromptRevision[];
      const target = chain.find((rev) => rev.seq === input.seq);
      if (!target) return problem(404, "no such revision on this endpoint");
      const options = {
        ...((endpoint.providerOptions ?? {}) as Record<string, unknown>),
      };
      if (target.prompt === null) {
        delete options[`${harness}_system_prompt`];
        delete options[`${harness}_prompt_mode`];
      } else {
        options[`${harness}_system_prompt`] = target.prompt;
        options[`${harness}_prompt_mode`] = target.mode;
      }
      endpoint.providerOptions = options as Json;
      endpoint.updatedAt = nowISO();
      await appendPromptRevision(
        promptRevisions,
        endpoint.id,
        harness as PromptHarness,
        { prompt: target.prompt, mode: target.mode },
        user.userID,
        request.headers.get("X-Ditto-Surface") ?? "api",
        target.seq,
      );
      return json(endpointView(endpoint));
    }
    if (rest === "sessions") return json({ sessions: sessions[endpoint.id] ?? [] });
    if (rest === "models-seen") {
      const routes = (endpoint.subagentRoutes ?? {}) as Record<string, string>;
      return json({
        models: (modelsSeen[endpoint.id] ?? []).map((model) => {
          const hit = subagentRule(
            routes,
            String(model.requested ?? ""),
            String(model.resolvedModel ?? ""),
          );
          return {
            ...model,
            subagentRule: hit?.rule ?? "",
            subagentModel: hit?.model ?? "",
          };
        }),
      });
    }
    if (rest === "savings") {
      const days = Number(url.searchParams.get("days") ?? "30");
      if (!Number.isInteger(days) || days < 1 || days > 365)
        return problem(400, "days must be between 1 and 365");
      const windows = savings[endpoint.id] ?? {};
      const nearest = [7, 30, 90].reduce((best, w) =>
        Math.abs(w - days) < Math.abs(best - days) ? w : best,
      );
      const base = windows[nearest] ?? {
        windowDays: days,
        requests: 0,
        byStrategy: [],
      };
      return json({ ...base, windowDays: days });
    }
    // Provider figures belong to the endpoint whose traffic they describe.
    // Serving one endpoint's 412 calls and $60 breakdown on every endpoint
    // contradicted each endpoint's own spend and Credits & usage.
    if (rest === "stats") return json({ rows: providerStatsByEndpoint[endpoint.id] ?? [] });
    // An endpoint with no traffic has no verdict, which is its own state in
    // the panel.
    if (rest === "status")
      return json(
        endpointHealthByEndpoint[endpoint.id] ?? {
          checkedAt: nowISO(),
          model: endpoint.model,
          failoverReturn: "session",
          degraded: false,
          providers: [],
          probes: [],
        },
      );
    if (rest === "webhooks" && method === "GET") return json({ webhooks: [] });
    if (rest === "move" && method === "POST") {
      if (endpoint.companyId && !canManage(endpoint.companyId))
        return problem(403, "this action requires the owner or admin role");
      const input = await body<{ companyId?: string | null }>(request);
      if (input.companyId && !canManage(String(input.companyId)))
        return problem(403, "this action requires the owner or admin role");
      endpoint.companyId = String(input.companyId ?? "");
      endpoint.accessPolicy = endpoint.companyId
        ? {
            mintKeys: "members",
            useKeys: "members",
            manage: "managers",
            selected: 0,
          }
        : null;
      endpoint.updatedAt = nowISO();
      return json(endpointView(endpoint));
    }
  }
  // --- model catalogs (every model picker) ---
  if (path === "/api/v5/models/openrouter" && method === "GET")
    return json({
      models: openRouterModels,
      recommendedModelIds: openRouterModels.filter((m) => m.recommended).map((m) => m.id),
    });
  if (path === "/api/v5/models/gm" && method === "GET")
    return json({ models: gmModels, recommendedModelIds: [] });
  // --- provider keys (BYOK) ---
  if (path === "/api/v5/key-storage/providers") return json({ providers: providerCatalog });
  if (path === "/api/v5/key-storage" && method === "GET") return json({ keys: personalKeys });
  if (path === "/api/v5/key-storage" && method === "PUT") {
    const input = await body<{ keys: Json[] }>(request);
    for (const k of input.keys ?? []) {
      // One key per provider and label, as the backend's (provider, label) key.
      const label = String(k.label ?? "");
      const existing = personalKeys.find(
        (p) => p.provider === k.provider && String(p.label ?? "") === label,
      );
      const next = {
        id: existing?.id ?? uuid(),
        label,
        provider: k.provider,
        keyHint: String(k.key ?? "").slice(-4),
        keyType: k.keyType ?? "authorization",
        configured: true,
        enabled: true,
        metadata: {},
      };
      if (existing) Object.assign(existing, next);
      else personalKeys.push(next);
    }
    return json({ keys: personalKeys });
  }
  if (path === "/api/v5/key-storage" && method === "PATCH") {
    const input = await body<{ keys: Json[] }>(request);
    for (const k of input.keys ?? []) {
      // As the backend: a key is (provider, label), "" being the original.
      const label = String(k.label ?? "");
      const existing = personalKeys.find(
        (p) => p.provider === k.provider && String(p.label ?? "") === label,
      );
      if (existing && k.enabled !== undefined) existing.enabled = k.enabled;
    }
    return json({ keys: personalKeys });
  }
  if (path === "/api/v5/key-storage" && method === "DELETE") {
    const input = await body<{
      providers?: string[];
      keys?: { provider: string; label?: string }[];
    }>(request);
    // `providers` is the shorthand for each provider's original (unlabelled) key.
    const refs = [
      ...(input.providers ?? []).map((provider) => ({ provider, label: "" })),
      ...(input.keys ?? []).map((k) => ({
        provider: k.provider,
        label: k.label ?? "",
      })),
    ];
    for (const ref of refs) {
      const i = personalKeys.findIndex(
        (p) => p.provider === ref.provider && String(p.label ?? "") === ref.label,
      );
      if (i >= 0) personalKeys.splice(i, 1);
    }
    return json(undefined, 204);
  }
  if ((match = m(/^\/api\/v5\/keys\/([^/]+)\/shares$/)))
    return json({ shares: personalShares[match[1]!] ?? [] });
  if ((match = m(/^\/api\/v5\/keys\/([^/]+)\/share$/)) && method === "POST") {
    const input = await body<{ companyId: string }>(request);
    const c = company(input.companyId);
    if (!c) return problem(404, "company not found");
    if (!canManage(c.id as string))
      return problem(403, "this action requires the owner or admin role");
    // The share route names a provider, which means its original (unlabelled) key.
    const personal = personalKeys.find(
      (p) => p.provider === match![1] && String(p.label ?? "") === "",
    );
    if (!personal) return problem(404, "no personal key for that provider");
    (personalShares[match[1]!] ??= []).push({
      companyId: c.id,
      companyName: c.name,
      companySlug: c.slug,
    });
    (companyKeys[c.id as string] ??= []).push({
      id: uuid(),
      provider: personal.provider,
      catalogSlug: personal.provider,
      keyHint: personal.keyHint,
      keyType: personal.keyType,
      baseUrlOverride: "",
      templateParams: {},
      source: "shared",
      sharedFromUid: user.userID,
      addedByUid: user.userID,
      priority: 100,
      enabled: true,
      createdAt: nowISO(),
      updatedAt: nowISO(),
      lastUsedAt: null,
    });
    return json({ ok: true });
  }
  if ((match = m(/^\/api\/v5\/keys\/([^/]+)\/share\/([^/]+)$/)) && method === "DELETE") {
    const list = personalShares[match[1]!] ?? [];
    const i = list.findIndex((s) => s.companyId === match![2]);
    if (i >= 0) list.splice(i, 1);
    const vault = companyKeys[match[2]!] ?? [];
    const j = vault.findIndex((k) => k.provider === match![1] && k.source === "shared");
    if (j >= 0) vault.splice(j, 1);
    return json(undefined, 204);
  }
  if ((match = m(/^\/api\/v5\/inference\/sessions\/([^/]+)\/traces$/))) {
    const session = Object.values(sessions)
      .flat()
      .find((s) => s.id === match![1]);
    if (!session) return problem(404, "session not found");
    return json({ session, traces: traces[session.id as string] ?? [] });
  }
  if ((match = m(/^\/api\/v5\/inference\/traces\/([^/]+)\/download$/)))
    return json({ url: `${url.origin}/mock-trace.json`, expiresIn: 900 });
  if ((match = m(/^\/api\/v5\/inference\/traces\/([^/]+)\/content$/)))
    return json({ trace: { note: "mock trace" }, systemPrompt: "" });
  if (path === "/mock-trace.json") return json({ note: "mock trace body" });

  // --- agents ---
  // --- service accounts ---
  if (path === "/api/v5/service-accounts" && method === "GET") {
    const companyId = url.searchParams.get("company") ?? "";
    return json({
      serviceAccounts: serviceAccounts.filter((a) =>
        companyId ? a.companyId === companyId : a.companyId === "" && a.ownerUid === user.userID,
      ),
    });
  }
  if (path === "/api/v5/service-accounts" && method === "POST") {
    const input = await body<{
      companyId?: string;
      name?: string;
      description?: string;
      spendLimitTokens?: number;
      spendPeriod?: string;
    }>(request);
    if (!input.name?.trim()) return problem(400, "name is required");
    if (input.companyId && !canManage(input.companyId))
      return problem(403, "manager access required");
    const created: Json = {
      id: id("svc-acct"),
      serviceUid: `svc_${uuid().replace(/-/g, "").slice(0, 16)}`,
      companyId: input.companyId ?? "",
      ownerUid: user.userID,
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      status: "active",
      createdByUid: user.userID,
      liveKeys: 0,
      spendLimitTokens: input.spendLimitTokens || null,
      spendPeriod: input.spendLimitTokens ? (input.spendPeriod ?? "monthly") : "never",
      spentTokens: 0,
      createdAt: nowISO(),
      disabledAt: null,
    };
    serviceAccounts.unshift(created);
    return json(created, 201);
  }
  if ((match = m(/^\/api\/v5\/service-accounts\/([^/]+)\/reattribute$/)) && method === "POST") {
    const account = serviceAccounts.find((a) => a.id === match![1]);
    if (
      !account ||
      (account.companyId ? !canManage(String(account.companyId)) : account.ownerUid !== user.userID)
    )
      return problem(404, "service account not found");
    const input = await body<{
      endpointId?: string;
      keyId?: string;
      sinceDays?: number;
    }>(request);
    const moved = (sessions[input.endpointId ?? ""] ?? []).filter(
      (s) => s.principalUid === user.userID && (!input.keyId || s.keyId === input.keyId),
    );
    for (const s of moved) {
      s.principalUid = account.serviceUid;
      s.principalKind = "service";
      s.principalName = account.name;
    }
    return json({
      since: new Date(Date.now() - (input.sinceDays || 365) * 86_400_000).toISOString(),
      until: nowISO(),
      sessions: moved.length,
      savings: moved.length * 6,
      calls: moved.length * 14,
      spend: moved.length * 14,
    });
  }
  if ((match = m(/^\/api\/v5\/service-accounts\/([^/]+)$/))) {
    const account = serviceAccounts.find((a) => a.id === match![1]);
    if (
      !account ||
      (account.companyId ? !canManage(String(account.companyId)) : account.ownerUid !== user.userID)
    )
      return problem(404, "service account not found");
    if (method === "PATCH") {
      const input = await body<{
        name?: string;
        description?: string;
        status?: string;
        spendLimitTokens?: number;
        spendPeriod?: string;
      }>(request);
      if (input.name !== undefined) account.name = input.name.trim();
      if (input.spendLimitTokens !== undefined)
        account.spendLimitTokens = input.spendLimitTokens > 0 ? input.spendLimitTokens : null;
      if (input.spendPeriod !== undefined) account.spendPeriod = input.spendPeriod;
      if (input.description !== undefined) account.description = input.description.trim();
      if (input.status !== undefined) {
        account.status = input.status;
        account.disabledAt = input.status === "disabled" ? nowISO() : null;
      }
      return json(account);
    }
    if (method === "DELETE") {
      account.status = "disabled";
      account.disabledAt = nowISO();
      account.liveKeys = 0;
      for (const list of Object.values(endpointKeys)) {
        for (const key of list) if (key.serviceAccountId === account.id) key.revokedAt = nowISO();
      }
      for (const endpoint of endpoints)
        if (endpoint.serviceAccountId === account.id) endpoint.serviceAccountId = "";
      return json(account);
    }
  }
  if (path === "/api/v5/agents" && method === "GET") return json({ agents: agentAccounts });
  if ((match = m(/^\/api\/v5\/agents\/([^/]+)(?:\/(pause|resume|revoke|threads))?$/))) {
    const agent = agentAccounts.find((a) => a.id === match![1]);
    if (!agent) return problem(404, "agent not found");
    const action = match[2];
    if (action === "pause") agent.status = "paused";
    if (action === "resume") agent.status = "active";
    if (action === "revoke") agent.status = "revoked";
    if (action === "threads") {
      if (method === "PUT") {
        const input = await body<{ threadIds: string[] }>(request);
        agent.threadGrantCount = input.threadIds.length;
        return json({ threadIds: input.threadIds });
      }
      return json({
        threadIds: ["thr-1", "thr-2", "thr-3"].slice(0, Number(agent.threadGrantCount)),
      });
    }
    if (!action && method === "PATCH") {
      const input = await body<{ readonly?: boolean; readScope?: string }>(request);
      if (input.readonly !== undefined) agent.readonly = input.readonly;
      if (input.readScope !== undefined) agent.readScope = input.readScope;
    }
    return json(agent);
  }
  if (path === "/api/v5/chat-agents" && method === "GET")
    return json({
      agents: chatAgents
        .filter((agent) => {
          const kg = url.searchParams.get("kg");
          return (
            !kg ||
            kg === agent.kgId ||
            (kg === `user_memories_${user.userID}` && !agent.kgId) ||
            (kg === "main" && !agent.kgId)
          );
        })
        .map((a) => ({ ...a, connections: connections[a.id as string] ?? [] })),
    });
  if (path === "/api/v5/chat-agents" && method === "POST") {
    const input = await body<{ name: string }>(request);
    const agent = {
      id: id("ca"),
      kind: "chat",
      name: input.name,
      mainThreadId: id("thr"),
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 0,
      lastActivityAt: null,
      createdAt: nowISO(),
      updatedAt: nowISO(),
      metadata: {},
      connections: [],
    };
    chatAgents.push(agent);
    connections[agent.id] = [];
    return json(agent, 201);
  }
  if ((match = m(/^\/api\/v5\/chat-agents\/([^/]+)(?:\/(.*))?$/))) {
    const agent = chatAgents.find((a) => a.id === match![1]);
    if (!agent) return problem(404, "agent not found");
    const rest = match[2] ?? "";
    if (rest === "" && method === "PATCH") {
      const input = await body<Json>(request);
      Object.assign(agent, input);
      return json(agent);
    }
    if (rest === "transfer" && method === "GET")
      return pendingAgentTransfers[agent.id as string]
        ? json(pendingAgentTransfers[agent.id as string])
        : problem(404, "no pending agent transfer");
    if (rest === "transfer" && method === "POST") {
      if (agent.kind === "main") return problem(400, "the Main Agent cannot be transferred");
      const input = await body<{ target: string }>(request);
      const target = input.target.trim().replace(/^@/, "").toLowerCase();
      const recipient = [...Object.values(members).flat(), ...people].find(
        (p) =>
          String(p.handle).toLowerCase() === target || String(p.email).toLowerCase() === target,
      );
      if (!recipient) return problem(404, "no Ditto account with that handle or email");
      const transfer = {
        transferId: 8000 + next(),
        agentId: agent.id,
        targetUsername: recipient.handle,
      };
      pendingAgentTransfers[agent.id as string] = transfer;
      return json(transfer);
    }
    if (rest === "move" && method === "POST") {
      if (agent.kind === "main") return problem(400, "the Main Agent cannot be moved");
      const input = await body<{ targetKg: string }>(request);
      const target = input.targetKg === "main" ? "" : input.targetKg;
      agent.kgId = target;
      for (const connection of connections[agent.id as string] ?? []) {
        if (connection.kind !== "inference_endpoint") continue;
        const endpoint = endpoints.find((e) => e.id === connection.refId);
        if (endpoint) endpoint.kgId = target;
      }
      return json({ agent, moved: {} });
    }
    if (rest === "connections" && method === "GET")
      return json({ connections: connections[agent.id as string] ?? [] });
    if (rest === "connections" && method === "POST") {
      const input = await body<{
        kind: string;
        name: string;
        sessionCooldownSeconds?: number;
        mint?: { expiresIn: string };
      }>(request);
      const keyId = 5000 + next();
      const connection = {
        id: id("conn"),
        agentId: agent.id,
        kind: input.kind,
        refId: String(keyId),
        name: input.name,
        sessionCooldownSeconds: input.sessionCooldownSeconds ?? 600,
        createdAt: nowISO(),
        lastUsedAt: null,
        expiresAt:
          input.mint?.expiresIn && input.mint.expiresIn !== "never"
            ? new Date(Date.parse(nowISO()) + 30 * 86_400_000).toISOString()
            : null,
        revokedAt: null,
        key: `ditto_mcp_${uuid().replace(/-/g, "")}`,
      };
      (connections[agent.id as string] ??= []).push({
        ...connection,
        key: undefined,
      });
      mcpKeys.push({
        id: keyId,
        name: input.name,
        createdAt: nowISO(),
        lastUsedAt: null,
        revokedAt: null,
        expiresAt: connection.expiresAt,
        agentId: agent.id,
      });
      return json(connection, 201);
    }
    if ((match = rest.match(/^connections\/([^/]+)$/))) {
      const list = connections[agent.id as string] ?? [];
      const connection = list.find((c) => c.id === match![1]);
      if (!connection) return problem(404, "connection not found");
      if (method === "DELETE") {
        list.splice(list.indexOf(connection), 1);
        return json(undefined, 204);
      }
      const input = await body<Json>(request);
      Object.assign(connection, input);
      return json(connection);
    }
  }
  if (path === "/api/v2/mcp/keys" && method === "GET") return json({ keys: mcpKeys });
  if ((match = m(/^\/api\/v2\/mcp\/servers\/([^/]+)\/oauth\/start$/)) && method === "POST") {
    const companyId = url.searchParams.get("company_id") ?? "";
    if (!canManage(companyId)) return problem(404, "MCP server not found");
    const connection = (mcpConnections[companyId] ?? []).find(
      (candidate) => candidate.id === match![1],
    );
    if (!connection) return problem(404, "MCP server not found");
    connection.oauthStatus = "connected";
    return json({ authorization_url: "https://oauth.example.test/authorize" });
  }
  if ((match = m(/^\/api\/v2\/mcp\/servers\/([^/]+)\/oauth$/)) && method === "DELETE") {
    const companyId = url.searchParams.get("company_id") ?? "";
    if (!canManage(companyId)) return problem(404, "MCP server not found");
    const connection = (mcpConnections[companyId] ?? []).find(
      (candidate) => candidate.id === match![1],
    );
    if (!connection) return problem(404, "MCP server not found");
    connection.oauthStatus = "not_connected";
    return json({ success: true, message: "MCP server OAuth disconnected" });
  }
  if (path === "/api/v2/mcp/keys" && method === "POST") {
    const input = await body<{ name?: string; expiresIn?: string }>(request);
    const key = {
      id: 5000 + next(),
      name: input.name ?? "",
      key: `ditto_mcp_${uuid().replace(/-/g, "")}`,
      createdAt: nowISO(),
      lastUsedAt: null,
      revokedAt: null,
      expiresAt: input.expiresIn
        ? new Date(Date.parse(nowISO()) + 30 * 86_400_000).toISOString()
        : null,
      agentId: null,
    };
    mcpKeys.push({ ...key, key: undefined });
    return json(key, 201);
  }
  if ((match = m(/^\/api\/v2\/mcp\/keys\/(\d+)$/)) && method === "DELETE") {
    const key = mcpKeys.find((k) => k.id === Number(match![1]));
    if (key) key.revokedAt = nowISO();
    return json({ success: true, message: "revoked" });
  }

  return problem(404, `no mock for ${method} ${path}`);
}
