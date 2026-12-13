import { fetchDitto } from "@heyditto/console-core";
import type {
  Company,
  CompanyDomain,
  EnterpriseAuth,
  CompanyInvitation,
  CompanyInvite,
  CompanyInviteLink,
  CompanyInviteLinkInfo,
  CompanyJoinOption,
  CompanyLifecycleSummary,
  CompanyMCPConnectionRequest,
  CompanyMember,
  CompanyMergeResult,
  CompanySubscriberMetrics,
  UpgradeHandleResult,
} from "./types";

const enc = encodeURIComponent;

function normalizeCompany(raw: Partial<Company>): Company {
  return {
    id: raw.id ?? "",
    slug: raw.slug ?? "",
    name: raw.name ?? "",
    description: raw.description ?? "",
    createdAt: raw.createdAt ?? "",
    createdByUid: raw.createdByUid,
    kind: raw.kind ?? "company",
    mainKgID: raw.mainKgID ?? "",
    role: raw.role ?? "",
    toolApprovalExpiryMinutes: raw.toolApprovalExpiryMinutes ?? 0,
  };
}

export const companyAPI = {
  async list(): Promise<Company[]> {
    const res = await fetchDitto<{ companies?: Partial<Company>[] }>("/api/v5/companies");
    return (res.companies ?? []).map(normalizeCompany);
  },
  async get(companyId: string): Promise<Company> {
    return normalizeCompany(
      await fetchDitto<Partial<Company>>(`/api/v5/companies/${enc(companyId)}`),
    );
  },
  async search(query: string): Promise<Company[]> {
    const res = await fetchDitto<{ companies?: Partial<Company>[] }>(
      `/api/v5/companies/search?q=${enc(query)}`,
    );
    return (res.companies ?? []).map(normalizeCompany);
  },
  async create(input: { name: string; slug?: string; description?: string }): Promise<Company> {
    return normalizeCompany(
      await fetchDitto<Partial<Company>>("/api/v5/companies", { method: "POST", body: input }),
    );
  },
  async update(
    companyId: string,
    input: { name?: string; description?: string; toolApprovalExpiryMinutes?: number },
  ) {
    return normalizeCompany(
      await fetchDitto<Partial<Company>>(`/api/v5/companies/${enc(companyId)}`, {
        method: "PATCH",
        body: input,
      }),
    );
  },
  async updateSlug(companyId: string, slug: string) {
    return normalizeCompany(
      await fetchDitto<Partial<Company>>(`/api/v5/companies/${enc(companyId)}/slug`, {
        method: "PATCH",
        body: { slug },
      }),
    );
  },
  async promoteToTeam(companyId: string) {
    return normalizeCompany(
      await fetchDitto<Partial<Company>>(`/api/v5/companies/${enc(companyId)}/promote-to-team`, {
        method: "POST",
      }),
    );
  },
  upgradeFromHandle(input: { newHandle: string; kgOption: "adopt" | "empty" }) {
    return fetchDitto<UpgradeHandleResult>("/api/v5/companies/upgrade-from-handle", {
      method: "POST",
      body: input,
    });
  },
  remove(companyId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}`, { method: "DELETE" });
  },
  lifecycle(companyId: string) {
    return fetchDitto<CompanyLifecycleSummary>(`/api/v5/companies/${enc(companyId)}/lifecycle`);
  },
  merge(companyId: string, targetCompanyId: string) {
    return fetchDitto<CompanyMergeResult>(`/api/v5/companies/${enc(companyId)}/merge`, {
      method: "POST",
      body: { targetCompanyId },
    });
  },
  metrics(companyId: string) {
    return fetchDitto<CompanySubscriberMetrics>(
      `/api/v5/companies/${enc(companyId)}/metrics/subscribers`,
    );
  },

  // ----- members -----
  /**
   * The server pages at 100 by default; the console directory cache asks for
   * the whole organization (server cap 2000) so local search is complete.
   */
  async members(companyId: string, options: { limit?: number } = {}): Promise<CompanyMember[]> {
    const suffix = options.limit ? `?limit=${options.limit}` : "";
    const res = await fetchDitto<{ members?: Partial<CompanyMember>[] }>(
      `/api/v5/companies/${enc(companyId)}/members${suffix}`,
    );
    return (res.members ?? []).map((m) => ({
      id: m.id ?? "",
      userUid: m.userUid ?? "",
      email: m.email ?? "",
      name: m.name ?? "",
      handle: m.handle ?? "",
      role: m.role ?? "member",
      status: m.status ?? "active",
      metadata: (m.metadata ?? {}) as Record<string, unknown>,
      createdAt: m.createdAt ?? "",
    }));
  },
  /** 202 = an invitation was created; unknown addresses also return a shareable acceptance URL. */
  addMember(companyId: string, input: { email?: string; uid?: string; role: string }) {
    return fetchDitto<{ acceptURL?: string; status?: string; email?: string }>(
      `/api/v5/companies/${enc(companyId)}/members`,
      { method: "POST", body: input },
    );
  },
  updateMember(companyId: string, memberId: string, role: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/members/${enc(memberId)}`, {
      method: "PATCH",
      body: { role },
    });
  },
  /** Replaces the member's org-maintained metadata object wholesale (null clears). */
  updateMemberMetadata(
    companyId: string,
    memberId: string,
    metadata: Record<string, unknown> | null,
  ) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/members/${enc(memberId)}`, {
      method: "PATCH",
      body: { metadata },
    });
  },
  /** Re-sends the invitation email to an existing user whose membership is still "invited". */
  resendMemberInvite(companyId: string, memberId: string) {
    return fetchDitto<unknown>(
      `/api/v5/companies/${enc(companyId)}/members/${enc(memberId)}/resend`,
      { method: "POST" },
    );
  },
  removeMember(companyId: string, memberId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/members/${enc(memberId)}`, {
      method: "DELETE",
    });
  },

  // ----- email invites -----
  async invites(companyId: string): Promise<CompanyInvite[]> {
    const res = await fetchDitto<{ invites?: Partial<CompanyInvite>[] }>(
      `/api/v5/companies/${enc(companyId)}/invites`,
    );
    return (res.invites ?? []).map((i) => ({
      id: i.id ?? "",
      email: i.email ?? "",
      role: i.role ?? "member",
      status: i.status ?? "pending",
      expiresAt: i.expiresAt ?? "",
      acceptURL: i.acceptURL ?? "",
    }));
  },
  createInvite(companyId: string, input: { email: string; role: string }) {
    return fetchDitto<CompanyInvite>(`/api/v5/companies/${enc(companyId)}/invites`, {
      method: "POST",
      body: input,
    });
  },
  /** Re-sends the invitation email; the previous link is replaced by a fresh one. */
  resendInvite(companyId: string, inviteId: string) {
    return fetchDitto<CompanyInvite>(
      `/api/v5/companies/${enc(companyId)}/invites/${enc(inviteId)}/resend`,
      { method: "POST" },
    );
  },
  revokeInvite(companyId: string, inviteId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/invites/${enc(inviteId)}`, {
      method: "DELETE",
    });
  },
  acceptEmailInvite(token: string) {
    return fetchDitto<unknown>(`/api/v5/company-invites/${enc(token)}/accept`, { method: "POST" });
  },

  // ----- incoming invitations (the caller was invited) -----
  async myInvitations(): Promise<CompanyInvitation[]> {
    const res = await fetchDitto<{ invitations?: Partial<CompanyInvitation>[] }>(
      "/api/v5/company-invitations",
    );
    return (res.invitations ?? []).map((i) => ({
      companyID: i.companyID ?? "",
      companySlug: i.companySlug ?? "",
      companyName: i.companyName ?? "",
      role: i.role ?? "member",
      inviterUsername: i.inviterUsername ?? "",
      inviterEmail: i.inviterEmail ?? "",
      createdAt: i.createdAt ?? "",
    }));
  },
  acceptMembership(companyId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/membership/accept`, {
      method: "POST",
    });
  },
  declineMembership(companyId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/membership/decline`, {
      method: "POST",
    });
  },

  // ----- Claude auto-connect (Enterprise Managed Auth) -----
  async enterpriseAuth(companyId: string): Promise<EnterpriseAuth> {
    return normalizeEnterpriseAuth(
      await fetchDitto<Partial<EnterpriseAuth>>(
        `/api/v5/companies/${enc(companyId)}/enterprise-auth`,
      ),
    );
  },
  async saveEnterpriseAuth(
    companyId: string,
    input: { enabled: boolean; trustedIssuer: string },
  ): Promise<EnterpriseAuth> {
    return normalizeEnterpriseAuth(
      await fetchDitto<Partial<EnterpriseAuth>>(
        `/api/v5/companies/${enc(companyId)}/enterprise-auth`,
        { method: "PUT", body: input },
      ),
    );
  },

  // ----- domains -----
  async domains(companyId: string): Promise<CompanyDomain[]> {
    const res = await fetchDitto<{ domains?: Partial<CompanyDomain>[] }>(
      `/api/v5/companies/${enc(companyId)}/domains`,
    );
    return (res.domains ?? []).map((d) => ({
      id: d.id ?? "",
      domain: d.domain ?? "",
      autoJoinRole: d.autoJoinRole ?? "member",
    }));
  },
  addDomain(companyId: string, input: { domain: string; autoJoinRole?: string }) {
    return fetchDitto<CompanyDomain>(`/api/v5/companies/${enc(companyId)}/domains`, {
      method: "POST",
      body: input,
    });
  },
  removeDomain(companyId: string, domainId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/domains/${enc(domainId)}`, {
      method: "DELETE",
    });
  },
  async joinOptions(): Promise<CompanyJoinOption[]> {
    const res = await fetchDitto<{ companies?: Partial<CompanyJoinOption>[] }>(
      "/api/v5/company-join-options",
    );
    return (res.companies ?? []).map((c) => ({
      id: c.id ?? "",
      slug: c.slug ?? "",
      name: c.name ?? "",
      description: c.description ?? "",
      autoJoinRole: c.autoJoinRole ?? "member",
    }));
  },
  joinByDomain(companyId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/join`, { method: "POST" });
  },

  // ----- shareable invite links -----
  async inviteLinks(companyId: string): Promise<CompanyInviteLink[]> {
    const res = await fetchDitto<{ links?: Partial<CompanyInviteLink>[] }>(
      `/api/v5/companies/${enc(companyId)}/invite-links`,
    );
    return (res.links ?? []).map(normalizeInviteLink);
  },
  async createInviteLink(
    companyId: string,
    input: {
      audience: "domains" | "emails" | "anyone";
      allowedDomains?: string[];
      allowedEmails?: string[];
      role: string;
      expiresInDays?: number;
    },
  ) {
    return normalizeInviteLink(
      await fetchDitto<Partial<CompanyInviteLink>>(
        `/api/v5/companies/${enc(companyId)}/invite-links`,
        {
          method: "POST",
          body: { ...input, baseURL: typeof window === "undefined" ? undefined : joinLinkOrigin() },
        },
      ),
    );
  },
  revokeInviteLink(companyId: string, linkId: string) {
    return fetchDitto<unknown>(`/api/v5/companies/${enc(companyId)}/invite-links/${enc(linkId)}`, {
      method: "DELETE",
    });
  },
  inviteLinkInfo(token: string) {
    return fetchDitto<CompanyInviteLinkInfo>(`/api/v5/company-invite-links/${enc(token)}`);
  },
  redeemInviteLink(token: string) {
    return fetchDitto<{ companyID: string; companySlug: string; role: string; status: string }>(
      `/api/v5/company-invite-links/${enc(token)}/redeem`,
      { method: "POST" },
    );
  },

  // ----- MCP connection requests (members asking to connect a server) -----
  async mcpConnectionRequests(companyId: string): Promise<CompanyMCPConnectionRequest[]> {
    const res = await fetchDitto<{ requests?: Partial<CompanyMCPConnectionRequest>[] }>(
      `/api/v5/companies/${enc(companyId)}/mcp-connection-requests`,
    );
    return (res.requests ?? []).map((r) => ({
      id: r.id ?? "",
      userUid: r.userUid ?? "",
      requesterName: r.requesterName ?? "",
      requesterEmail: r.requesterEmail ?? "",
      mcpServerId: r.mcpServerId ?? "",
      mcpServerName: r.mcpServerName ?? "",
      mcpServerDescription: r.mcpServerDescription ?? "",
      status: r.status ?? "pending",
      requestedAt: r.requestedAt ?? "",
      reviewedAt: r.reviewedAt ?? "",
      reviewedByUid: r.reviewedByUid ?? "",
    }));
  },
  reviewMCPConnectionRequest(companyId: string, requestId: string, status: "approved" | "denied") {
    return fetchDitto<{ id: string; status: string }>(
      `/api/v5/companies/${enc(companyId)}/mcp-connection-requests/${enc(requestId)}`,
      { method: "PATCH", body: { status } },
    );
  },
};

function normalizeInviteLink(l: Partial<CompanyInviteLink>): CompanyInviteLink {
  return {
    id: l.id ?? "",
    url: l.url ?? "",
    token: l.token ?? "",
    audience: l.audience ?? "anyone",
    allowedDomains: l.allowedDomains ?? [],
    allowedEmails: l.allowedEmails ?? [],
    role: l.role ?? "member",
    useCount: l.useCount ?? 0,
    createdAt: l.createdAt ?? "",
    expiresAt: l.expiresAt ?? "",
    revokedAt: l.revokedAt ?? "",
    active: l.active ?? true,
  };
}

/**
 * Invite links are redeemed in the Ditto app (`/companies/join/<token>`), so the
 * link a manager copies always targets the app that matches the selected
 * backend, not the console origin.
 */
export function joinLinkOrigin(appURL = "https://app.heyditto.ai") {
  return appURL;
}

export function joinLinkFor(link: { token?: string; url?: string }, appURL = joinLinkOrigin()) {
  const token = link.token?.trim() || link.url?.match(/\/companies\/join\/([^/?#]+)/)?.[1] || "";
  return `${appURL}/companies/join/${encodeURIComponent(token)}`;
}

export const COMPANY_ROLES = ["owner", "admin", "member", "viewer"] as const;

export function roleRank(role: string) {
  switch (role) {
    case "owner":
      return 4;
    case "admin":
      return 3;
    case "editor":
    case "member":
      return 2;
    case "viewer":
      return 1;
    default:
      return 0;
  }
}

export function isManager(role: string | null | undefined) {
  return role === "owner" || role === "admin";
}

function normalizeEnterpriseAuth(raw: Partial<EnterpriseAuth>): EnterpriseAuth {
  return {
    enabled: Boolean(raw.enabled),
    trustedIssuer: raw.trustedIssuer ?? "",
    issuerKind: raw.issuerKind === "claude" || raw.issuerKind === "idp" ? raw.issuerKind : "",
    tenantId: raw.tenantId ?? "",
    authorizationServer: raw.authorizationServer ?? "",
    mcpServerUrl: raw.mcpServerUrl ?? "",
    clientIds: raw.clientIds ?? [],
    setupDocsUrl: raw.setupDocsUrl ?? "",
  };
}
