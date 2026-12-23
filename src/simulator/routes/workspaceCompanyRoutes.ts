/**
 * Settings → Companies: the company list and everything under one company
 * (members, invites, domains, join links, MCP connection requests, graphs,
 * lifecycle, subscriber metrics, credits), plus incoming invitations,
 * handle upgrades and company search.
 */
import {
  SIMULATOR_DISPLAY_NAME,
  SIMULATOR_EMAIL,
  SIMULATOR_USER_ID,
} from "../simulatorConfig"
import { failure, noContent, reply, route, type SimulatorRoute } from "./router"
import {
  companyCredits,
  companyGraphResponse,
  companyGraphs,
  companyLifecycle,
  dropCompany,
  findApp,
  findCompany,
  isManager,
  MAIN_KG_ID,
  nextWorkspaceId,
  SIM_DIRECTORY_COMPANIES,
  SIM_DOMAIN_JOIN_OPTIONS,
  SIM_USER_HANDLE,
  type SimApp,
  type SimCompany,
  type SimMember,
  slugifyHandle,
  workspace,
  workspaceNow,
} from "./workspaceState"

const COMPANY_ROLES = new Set(["owner", "admin", "member", "viewer"])
/** The inviting company existed long before Maya joined it. */
const INVITING_COMPANY_FOUNDED_AT = "2025-11-03T17:00:00.000Z"
/** 1 USD buys 1e9 Ditto tokens; 1 USD is 100,000 millicents. */
const TOKENS_PER_MILLICENT = 10_000

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

const handleTaken = (slug: string, exceptId = "") =>
  workspace.companies.some((c) => c.slug === slug && c.id !== exceptId) ||
  SIM_DIRECTORY_COMPANIES.some((c) => c.slug === slug) ||
  slug === SIM_USER_HANDLE

function selfMember(role: string): SimMember {
  return {
    id: `sim-member-${nextWorkspaceId()}`,
    userUid: SIMULATOR_USER_ID,
    email: SIMULATOR_EMAIL,
    name: SIMULATOR_DISPLAY_NAME,
    handle: SIM_USER_HANDLE,
    role,
    status: "active",
    createdAt: workspaceNow(),
  }
}

function addCompany(fields: Partial<SimCompany> & { name: string }) {
  const company: SimCompany = {
    id: `sim-company-${nextWorkspaceId()}`,
    slug: slugifyHandle(fields.name),
    description: "",
    createdAt: workspaceNow(),
    kind: "company",
    mainKgID: "",
    role: "owner",
    ...fields,
  }
  workspace.companies.push(company)
  workspace.members[company.id] = [selfMember(company.role)]
  return company
}

function provisionMainGraph(company: SimCompany, kgID?: string): SimApp {
  const existing = companyGraphs(company.id).find((g) => g.isMain)
  if (existing) return existing
  const main: SimApp = {
    appID: `sim-${company.slug}-main`,
    kgID: kgID ?? `app_${company.slug.replace(/-/g, "_")}_simulator`,
    name: `${company.name} graph`,
    slug: "",
    path: "",
    kind: "graph",
    companyId: company.id,
    parentAppID: "",
    parentGroupId: "",
    isMain: true,
    enabled: true,
    archived: false,
    createdAt: workspaceNow(),
    metadata: {
      description: "",
      landingURL: "",
      appURL: "",
      xURL: "",
      youtubeURL: "",
      instagramURL: "",
      linkedinURL: "",
    },
  }
  workspace.apps.push(main)
  company.mainKgID = main.kgID
  return main
}

/** Resolve the company and, for writes, require a manager role. */
function managed(companyId: string) {
  const company = findCompany(companyId)
  if (!company) return { error: failure(404, "Company not found") }
  if (!isManager(company))
    return {
      error: failure(403, "Only company owners and admins can do that"),
    }
  return { company }
}

/** Team companies a demo visitor may own; Omni Aura already uses one. */
const SIM_COMPANY_LIMIT = 3

export const workspaceCompanyRoutes: SimulatorRoute[] = [
  // Plan quotas. The company count follows the live list, so "Create company"
  // stays reachable until the visitor has made a couple of their own.
  route("GET", "/api/v5/entitlements", () => ({
    tier: 3,
    entitlements: [
      // Spaces are unlimited on every plan (DITTO-2668).
      { resource: "dedicated_graph", limit: -1, used: 1 },
      {
        resource: "company",
        limit: SIM_COMPANY_LIMIT,
        used: workspace.companies.filter(
          (c) => c.kind === "company" && c.role === "owner"
        ).length,
      },
      { resource: "app", limit: 10, used: 0 },
    ],
  })),

  // ----- company list, search, create, handle upgrade -----
  route("GET", "/api/v5/companies", () => ({
    companies: workspace.companies.map((c) => ({ ...c })),
  })),
  route("GET", "/api/v5/companies/search", ({ query }) => {
    const q = (query.get("q") ?? "").trim().replace(/^@/, "").toLowerCase()
    const all = [
      ...workspace.companies.map(({ id, slug, name }) => ({ id, slug, name })),
      ...SIM_DIRECTORY_COMPANIES.filter((d) => !findCompany(d.id)),
    ]
    return {
      companies: q
        ? all.filter(
            (c) => c.slug.includes(q) || c.name.toLowerCase().includes(q)
          )
        : all,
    }
  }),
  route("POST", "/api/v5/companies", ({ body }) => {
    const name = text(body.name)
    if (!name) return failure(422, "Company name is required")
    const slug = slugifyHandle(text(body.slug) || name)
    if (!slug) return failure(422, "Choose a handle with letters or numbers")
    if (handleTaken(slug)) return failure(409, `@${slug} is already taken`)
    return addCompany({ name, slug })
  }),
  route("POST", "/api/v5/companies/upgrade-from-handle", ({ body }) => {
    const kgOption = body.kgOption === "empty" ? "empty" : "adopt"
    const companyHandle = slugifyHandle(text(body.companyHandle))
    const newHandle = slugifyHandle(text(body.newHandle))
    if (!companyHandle && !newHandle)
      return failure(422, "Choose a new personal handle or a company handle")
    const slug = companyHandle || SIM_USER_HANDLE
    if (companyHandle && handleTaken(slug))
      return failure(409, `@${slug} is already taken`)
    if (newHandle && handleTaken(newHandle))
      return failure(409, `@${newHandle} is already taken`)
    const company = addCompany({
      name: companyHandle ? text(body.companyHandle) : SIMULATOR_DISPLAY_NAME,
      slug,
    })
    provisionMainGraph(company, kgOption === "adopt" ? MAIN_KG_ID : undefined)
    return {
      company: { ...company },
      newHandle: newHandle || SIM_USER_HANDLE,
      mainKgID: company.mainKgID,
      kgOption,
    }
  }),

  // ----- one company -----
  route("PATCH", "/api/v5/companies/:companyId", ({ params, body }) => {
    const { company, error } = managed(params.companyId)
    if (error) return error
    if (body.name !== undefined) {
      const name = text(body.name)
      if (!name) return failure(422, "Company name is required")
      company.name = name
    }
    if (typeof body.description === "string")
      company.description = body.description.trim()
    return { ...company }
  }),
  route("DELETE", "/api/v5/companies/:companyId", ({ params }) => {
    const company = findCompany(params.companyId)
    if (!company) return failure(404, "Company not found")
    if (company.role !== "owner")
      return failure(403, "Only the owner can delete this company")
    dropCompany(company.id)
    return { ok: true }
  }),
  route("PATCH", "/api/v5/companies/:companyId/slug", ({ params, body }) => {
    const { company, error } = managed(params.companyId)
    if (error) return error
    const slug = slugifyHandle(text(body.slug))
    if (!slug) return failure(422, "Choose a handle with letters or numbers")
    if (handleTaken(slug, company.id))
      return failure(409, `@${slug} is already taken`)
    company.slug = slug
    return { ...company }
  }),
  route(
    "POST",
    "/api/v5/companies/:companyId/promote-to-team",
    ({ params }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      company.kind = "company"
      return { ...company }
    }
  ),
  route("POST", "/api/v5/companies/:companyId/merge", ({ params, body }) => {
    const source = findCompany(params.companyId)
    const target = findCompany(text(body.targetCompanyId))
    if (!source || !target) return failure(404, "Company not found")
    if (source.id === target.id)
      return failure(422, "Choose a different company to merge into")
    if (source.role !== "owner" || !isManager(target))
      return failure(403, "You need to own both companies to merge them")
    const moved = companyLifecycle(source.id)
    for (const app of workspace.apps) {
      if (app.companyId !== source.id) continue
      app.companyId = target.id
      if (app.isMain) {
        app.isMain = false
        app.slug ||= source.slug
        app.path ||= source.slug
      }
    }
    const targetMembers = (workspace.members[target.id] ??= [])
    for (const member of workspace.members[source.id] ?? []) {
      if (!targetMembers.some((m) => m.userUid === member.userUid))
        targetMembers.push({ ...member, role: "member" })
    }
    const targetDomains = (workspace.domains[target.id] ??= [])
    for (const domain of workspace.domains[source.id] ?? []) {
      if (!targetDomains.some((d) => d.domain === domain.domain))
        targetDomains.push(domain)
    }
    const credits = companyCredits(target.id)
    credits.balanceTokens += companyCredits(source.id).balanceTokens
    dropCompany(source.id)
    return { target: { ...target }, moved }
  }),
  route("GET", "/api/v5/companies/:companyId/lifecycle", ({ params }) =>
    companyLifecycle(params.companyId)
  ),
  route("GET", "/api/v5/me/metrics/subscribers", () => ({
    kgID: MAIN_KG_ID,
    currentSubscribers: 0,
    activity: [],
    series: [],
  })),
  route("GET", "/api/v5/graphs/:appId/metrics/subscribers", ({ params }) => {
    const graph = findApp(params.appId)
    if (!graph || graph.kind !== "graph" || graph.archived)
      return failure(404, "Space not found")
    if (graph.companyId) {
      const { error } = managed(graph.companyId)
      if (error) return error
    }
    const metrics = graph.isMain
      ? workspace.metrics[graph.companyId]
      : undefined
    return {
      kgID: graph.kgID,
      currentSubscribers: metrics?.currentSubscribers ?? 0,
      series: metrics?.series ?? [],
      activity: metrics?.activity ?? [],
    }
  }),
  route(
    "GET",
    "/api/v5/companies/:companyId/metrics/subscribers",
    ({ params }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const metrics = workspace.metrics[params.companyId]
      return {
        kgID: company?.mainKgID ?? "",
        currentSubscribers: metrics?.currentSubscribers ?? 0,
        series: metrics?.series ?? [],
        activity: metrics?.activity ?? [],
      }
    }
  ),

  // ----- graphs -----
  route("GET", "/api/v5/companies/:companyId/graphs", ({ params }) => {
    const company = findCompany(params.companyId)
    if (!company) return { graphs: [] }
    return {
      graphs: companyGraphs(company.id).map((g) =>
        companyGraphResponse(g, company.role)
      ),
    }
  }),
  route(
    "POST",
    "/api/v5/companies/:companyId/provision-graph",
    ({ params }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      provisionMainGraph(company)
      return { ...company }
    }
  ),

  // ----- credits -----
  route("GET", "/api/v5/companies/:companyId/credits", ({ params }) => {
    const company = findCompany(params.companyId)
    const credits = companyCredits(params.companyId)
    return {
      balanceTokens: credits.balanceTokens,
      balanceMillicents: credits.balanceTokens / TOKENS_PER_MILLICENT,
      allowances: [],
      purchases: credits.purchases,
      canManage: company ? isManager(company) : false,
    }
  }),
  route(
    "POST",
    "/api/v5/companies/:companyId/credits/transfer",
    ({ params, body }) => {
      const company = findCompany(params.companyId)
      if (!company) return failure(404, "Company not found")
      const tokens = Number(body.tokens)
      if (!Number.isInteger(tokens) || tokens <= 0)
        return failure(422, "Enter a whole number of tokens")
      const credits = companyCredits(company.id)
      const paymentId = `sim-transfer-${nextWorkspaceId()}`
      credits.balanceTokens += tokens
      credits.purchases.unshift({
        id: paymentId,
        tokens,
        cents: 0,
        createdAt: workspaceNow(),
        createdByUid: SIMULATOR_USER_ID,
      })
      return {
        balanceTokens: credits.balanceTokens,
        transferredTokens: tokens,
        paymentId,
      }
    }
  ),

  // ----- members -----
  route("GET", "/api/v5/companies/:companyId/members", ({ params }) => ({
    members: (workspace.members[params.companyId] ?? []).map((m) => ({
      ...m,
    })),
  })),
  route("POST", "/api/v5/companies/:companyId/members", ({ params, body }) => {
    const { company, error } = managed(params.companyId)
    if (error) return error
    const role = text(body.role) || "member"
    if (!COMPANY_ROLES.has(role)) return failure(422, "Unknown role")
    const members = (workspace.members[company.id] ??= [])
    const uid = text(body.uid)
    if (uid) {
      if (members.some((m) => m.userUid === uid))
        return failure(409, "They are already a member")
      members.push({
        id: `sim-member-${nextWorkspaceId()}`,
        userUid: uid,
        email: "",
        name: "",
        handle: "",
        role,
        status: "active",
        createdAt: workspaceNow(),
      })
      return { status: "active", email: "", acceptURL: "" }
    }
    const email = text(body.email).toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      return failure(422, "Enter a valid email address")
    if (members.some((m) => m.email.toLowerCase() === email))
      return failure(409, "They are already a member")
    const invites = (workspace.invites[company.id] ??= [])
    const existing = invites.find((i) => i.email === email)
    if (existing) {
      existing.role = role
      return reply(
        { acceptURL: existing.acceptURL, status: "pending", email },
        202
      )
    }
    const n = nextWorkspaceId()
    const invite = {
      id: `sim-invite-${n}`,
      email,
      role,
      status: "pending",
      expiresAt: workspaceNow(14),
      acceptURL: `/companies/join/${company.slug}-invite-${n}`,
    }
    invites.push(invite)
    return reply({ acceptURL: invite.acceptURL, status: "pending", email }, 202)
  }),
  route(
    "PATCH",
    "/api/v5/companies/:companyId/members/:memberId",
    ({ params, body }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const members = workspace.members[company.id] ?? []
      const member = members.find((m) => m.id === params.memberId)
      if (!member) return failure(404, "Member not found")
      const role = text(body.role)
      if (!COMPANY_ROLES.has(role)) return failure(422, "Unknown role")
      if (
        member.role === "owner" &&
        role !== "owner" &&
        members.filter((m) => m.role === "owner").length === 1
      )
        return failure(409, "A company needs at least one owner")
      member.role = role
      return { ...member }
    }
  ),
  route(
    "DELETE",
    "/api/v5/companies/:companyId/members/:memberId",
    ({ params }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const members = workspace.members[company.id] ?? []
      const member = members.find((m) => m.id === params.memberId)
      if (!member) return failure(404, "Member not found")
      if (
        member.role === "owner" &&
        members.filter((m) => m.role === "owner").length === 1
      )
        return failure(409, "A company needs at least one owner")
      workspace.members[company.id] = members.filter((m) => m !== member)
      return noContent()
    }
  ),

  // ----- domain join (Settings -> Companies "You can join") -----
  route("GET", "/api/v5/company-join-options", () => ({
    companies: SIM_DOMAIN_JOIN_OPTIONS.filter((c) => !findCompany(c.id)).map(
      (c) => ({ ...c })
    ),
  })),
  route("POST", "/api/v5/companies/:companyId/join", ({ params }) => {
    if (findCompany(params.companyId))
      return failure(409, "you already belong to this company")
    const option = SIM_DOMAIN_JOIN_OPTIONS.find(
      (c) => c.id === params.companyId
    )
    if (!option)
      return failure(
        403,
        "your email domain is not allowed to join this company"
      )
    const company = addCompany({
      id: option.id,
      slug: option.slug,
      name: option.name,
      description: option.description,
      role: option.autoJoinRole,
    })
    return { companyID: company.id, role: company.role, status: "joined" }
  }),

  // ----- membership (incoming invitations) -----
  route("GET", "/api/v5/company-invitations", () => ({
    invitations: workspace.invitations.map((i) => ({ ...i })),
  })),
  route(
    "POST",
    "/api/v5/companies/:companyId/membership/accept",
    ({ params }) => {
      const invitation = workspace.invitations.find(
        (i) => i.companyID === params.companyId
      )
      if (!invitation) return failure(404, "Invitation not found")
      workspace.invitations = workspace.invitations.filter(
        (i) => i !== invitation
      )
      if (!findCompany(invitation.companyID)) {
        const company: SimCompany = {
          id: invitation.companyID,
          slug: invitation.companySlug,
          name: invitation.companyName,
          description: "",
          createdAt: workspaceNow(),
          kind: "company",
          mainKgID: "",
          role: invitation.role,
        }
        workspace.companies.push(company)
        workspace.members[company.id] = [
          {
            id: `sim-member-${nextWorkspaceId()}`,
            userUid: `sim-user-${invitation.inviterUsername}`,
            email: invitation.inviterEmail,
            name: "Alex Kim",
            handle: invitation.inviterUsername,
            role: "owner",
            status: "active",
            createdAt: INVITING_COMPANY_FOUNDED_AT,
          },
          selfMember(invitation.role),
        ]
        provisionMainGraph(company)
      }
      return { ok: true, companyID: invitation.companyID }
    }
  ),
  route(
    "POST",
    "/api/v5/companies/:companyId/membership/decline",
    ({ params }) => {
      const before = workspace.invitations.length
      workspace.invitations = workspace.invitations.filter(
        (i) => i.companyID !== params.companyId
      )
      if (workspace.invitations.length === before)
        return failure(404, "Invitation not found")
      return { ok: true }
    }
  ),

  // ----- invites (outgoing) -----
  route("GET", "/api/v5/companies/:companyId/invites", ({ params }) => ({
    invites: (workspace.invites[params.companyId] ?? []).map((i) => ({
      ...i,
    })),
  })),
  route(
    "DELETE",
    "/api/v5/companies/:companyId/invites/:inviteId",
    ({ params }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const invites = workspace.invites[company.id] ?? []
      if (!invites.some((i) => i.id === params.inviteId))
        return failure(404, "Invite not found")
      workspace.invites[company.id] = invites.filter(
        (i) => i.id !== params.inviteId
      )
      return noContent()
    }
  ),

  // ----- domains -----
  route("GET", "/api/v5/companies/:companyId/domains", ({ params }) => ({
    domains: (workspace.domains[params.companyId] ?? []).map((d) => ({
      ...d,
    })),
  })),
  route("POST", "/api/v5/companies/:companyId/domains", ({ params, body }) => {
    const { company, error } = managed(params.companyId)
    if (error) return error
    const domain = text(body.domain)
      .toLowerCase()
      .replace(/^@/, "")
      .replace(/^https?:\/\//, "")
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain))
      return failure(422, "Enter a domain like northstar.example")
    const domains = (workspace.domains[company.id] ??= [])
    if (domains.some((d) => d.domain === domain))
      return failure(409, `${domain} is already added`)
    const row = {
      id: `sim-domain-${nextWorkspaceId()}`,
      domain,
      autoJoinRole: text(body.autoJoinRole) || "member",
    }
    domains.push(row)
    return row
  }),
  route(
    "DELETE",
    "/api/v5/companies/:companyId/domains/:domainId",
    ({ params }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const domains = workspace.domains[company.id] ?? []
      if (!domains.some((d) => d.id === params.domainId))
        return failure(404, "Domain not found")
      workspace.domains[company.id] = domains.filter(
        (d) => d.id !== params.domainId
      )
      return noContent()
    }
  ),

  // ----- shareable invite links -----
  route("GET", "/api/v5/companies/:companyId/invite-links", ({ params }) => ({
    links: (workspace.inviteLinks[params.companyId] ?? []).map((l) => ({
      ...l,
    })),
  })),
  route(
    "POST",
    "/api/v5/companies/:companyId/invite-links",
    ({ params, body }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const audience = text(body.audience) || "anyone"
      if (!["anyone", "domains", "emails"].includes(audience))
        return failure(422, "Unknown audience")
      const list = (value: unknown) =>
        Array.isArray(value)
          ? value.map((v) => String(v).trim()).filter(Boolean)
          : []
      const allowedDomains = list(body.allowedDomains)
      const allowedEmails = list(body.allowedEmails)
      if (audience === "domains" && allowedDomains.length === 0)
        return failure(422, "Add at least one domain")
      if (audience === "emails" && allowedEmails.length === 0)
        return failure(422, "Add at least one email address")
      const n = nextWorkspaceId()
      const token = `${company.slug}-join-${n}`
      const days = Number(body.expiresInDays) || 0
      const base = text(body.baseURL)
      const link = {
        id: `sim-link-${n}`,
        url: `${base}/companies/join/${token}`,
        token,
        audience,
        allowedDomains,
        allowedEmails,
        role: text(body.role) || "member",
        useCount: 0,
        createdAt: workspaceNow(),
        expiresAt: days > 0 ? workspaceNow(days) : "",
        revokedAt: "",
        active: true,
      }
      ;(workspace.inviteLinks[company.id] ??= []).unshift(link)
      return link
    }
  ),
  route(
    "DELETE",
    "/api/v5/companies/:companyId/invite-links/:linkId",
    ({ params }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const link = (workspace.inviteLinks[company.id] ?? []).find(
        (l) => l.id === params.linkId
      )
      if (!link) return failure(404, "Invite link not found")
      link.active = false
      link.revokedAt = workspaceNow()
      return noContent()
    }
  ),

  // ----- MCP connection requests -----
  route(
    "GET",
    "/api/v5/companies/:companyId/mcp-connection-requests",
    ({ params }) => ({
      requests: (workspace.mcpRequests[params.companyId] ?? []).map((r) => ({
        ...r,
      })),
    })
  ),
  route(
    "PATCH",
    "/api/v5/companies/:companyId/mcp-connection-requests/:requestId",
    ({ params, body }) => {
      const { company, error } = managed(params.companyId)
      if (error) return error
      const status = body.status
      if (status !== "approved" && status !== "denied")
        return failure(422, "Status must be approved or denied")
      const requests = workspace.mcpRequests[company.id] ?? []
      const request = requests.find((r) => r.id === params.requestId)
      if (!request) return failure(404, "Request not found")
      if (status === "denied") {
        workspace.mcpRequests[company.id] = requests.filter(
          (r) => r !== request
        )
      } else {
        request.status = "approved"
        request.reviewedAt = workspaceNow()
        request.reviewedByUid = SIMULATOR_USER_ID
      }
      return { id: request.id, status }
    }
  ),
]
