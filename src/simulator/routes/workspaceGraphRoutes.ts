/**
 * Developer apps and dedicated graphs: the Developer tab's app list and app
 * settings, Settings → Spaces (create, rename, promote, share, transfer,
 * graph keys and their thread scopes), incoming graph transfers, and the
 * Memories picker's knowledge-graph list, alias resolution and deletion.
 */
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { SIMULATOR_UID_HEADER } from "../simulatorAccounts"
import { simulatorSecondaryKnowledgeGraphs } from "./accountMerge"
import { failure, noContent, route, type SimulatorRoute } from "./router"
import {
  accessibleKnowledgeGraphs,
  appResponse,
  findApp,
  findCompany,
  isManager,
  nextWorkspaceId,
  removeApp,
  SIM_DIRECTORY_COMPANIES,
  type SimApp,
  slugifyHandle,
  workspace,
  workspaceNow,
} from "./workspaceState"

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

const METADATA_FIELDS = [
  "description",
  "landingURL",
  "appURL",
  "xURL",
  "youtubeURL",
  "instagramURL",
  "linkedinURL",
] as const

/** People the transfer and share forms can address by @handle or email. */
const SIM_PEOPLE = [
  {
    uid: "sim-member-2",
    username: "maya",
    email: "maya@example.com",
    name: "Maya Chen",
  },
  {
    uid: "sim-user-priya",
    username: "priya",
    email: "priya@northstar.example",
    name: "Priya Shah",
  },
  {
    uid: "sim-user-alex",
    username: "alex",
    email: "alex@example.com",
    name: "Alex Kim",
  },
  {
    uid: "sim-external-guest",
    username: "jordan",
    email: "jordan@fieldwork.example",
    name: "Jordan Lee",
  },
]

const findPerson = (target: string) => {
  const needle = target.replace(/^@/, "").toLowerCase()
  return SIM_PEOPLE.find(
    (p) => p.username === needle || p.email.toLowerCase() === needle
  )
}

/** A new graph or app row with every field a fresh one has. */
export function newApp(fields: Partial<SimApp> & { name: string }): SimApp {
  const n = nextWorkspaceId()
  const slug = slugifyHandle(fields.name) || `space-${n}`
  const appID = `sim-${slug}-${n}`
  return {
    appID,
    kgID: `app_${appID.replace(/-/g, "_")}_${SIMULATOR_USER_ID.replace(/-/g, "_")}`,
    slug,
    path: slug,
    kind: "graph",
    companyId: "",
    parentAppID: "",
    parentGroupId: "",
    isMain: false,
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
    ...fields,
  }
}

/** Only graphs/apps the caller owns or manages through a company. */
function ownedApp(appID: string) {
  const app = findApp(appID)
  if (!app) return { error: failure(404, "Not found") }
  if (app.companyId) {
    const company = findCompany(app.companyId)
    if (!company || !isManager(company))
      return { error: failure(403, "Only company managers can change this") }
  }
  return { app }
}

function spaceMemberForMcp(
  appID: string,
  headers?: Record<string, string>
):
  | {
      error: ReturnType<typeof failure>
      app?: undefined
      uid?: undefined
      canManage?: undefined
    }
  | { error?: undefined; app: SimApp; uid: string; canManage: boolean } {
  const app = findApp(appID)
  if (!app || workspace.deletedKnowledgeGraphs.has(app.appID)) {
    return { error: failure(404, "Space not found") }
  }
  const actingUid = text(headers?.[SIMULATOR_UID_HEADER]) || SIMULATOR_USER_ID
  if (actingUid !== SIMULATOR_USER_ID) {
    if (app.companyId) {
      const companyMember = (workspace.members[app.companyId] ?? []).find(
        (m) => m.userUid === actingUid
      )
      if (companyMember) {
        return {
          app,
          uid: actingUid,
          canManage:
            companyMember.role === "owner" || companyMember.role === "admin",
        }
      }
    }
    const shares = workspace.graphShares[app.appID] ?? []
    const isSharedMember = shares.some(
      (s) =>
        (s.subjectType === "user" && s.subjectId === actingUid) ||
        (s.subjectType === "company" &&
          (workspace.members[s.subjectId] ?? []).some(
            (m) => m.userUid === actingUid
          ))
    )
    if (!isSharedMember) {
      return { error: failure(404, "Space not found") }
    }
    return { app, uid: actingUid, canManage: false }
  }
  if (app.companyId) {
    const company = findCompany(app.companyId)
    if (!company) {
      return { error: failure(404, "Space not found") }
    }
    return { app, uid: actingUid, canManage: isManager(company) }
  }
  return { app, uid: actingUid, canManage: true }
}

function archivedSpaceResponse(app: SimApp) {
  const company = app.companyId ? findCompany(app.companyId) : undefined
  return {
    parentAppID: app.parentAppID || app.parentGroupId || undefined,
    appID: app.appID,
    kgID: app.kgID,
    name: app.name,
    slug: app.slug || app.appID,
    // Never stamped at read time: a GET must not move the simulator clock.
    archivedAt: app.archivedAt ?? app.createdAt,
    archivedBy: SIMULATOR_USER_ID,
    mode: company ? "company" : "personal",
    companyID: company?.id,
    companySlug: company?.slug,
    companyName: company?.name,
    canRestore: company ? isManager(company) : true,
    canRead: true,
    owned: !company,
  }
}

// Mirrors core.ArchiveSpace/UnarchiveSpace: managers only, spaces only, an
// organization's main Space and a parent with live sub-spaces are refused,
// and repeating a call changes nothing.
// The archive state change itself, shared by the archive routes and the
// admin app PATCH (which, as on the backend, routes a Space through the same
// rules). Returns a refusal, or undefined after applying the change.
function applySpaceArchived(app: SimApp, archive: boolean) {
  // A deleted Space is gone from every list; it cannot be archived or
  // brought back through archive.
  if (workspace.deletedKnowledgeGraphs.has(app.appID))
    return failure(404, "Not found")
  if (!archive && app.archived) {
    const parentID = app.parentAppID || app.parentGroupId
    const parent = parentID ? findApp(parentID) : undefined
    if (parent?.archived)
      return failure(409, "Restore the parent space first, then this space")
  }
  if (archive && !app.archived) {
    if (app.isMain)
      return failure(409, "An organization's main Space can't be archived")
    if (
      workspace.apps.some(
        (a) =>
          a.kind === "graph" &&
          (a.parentAppID === app.appID || a.parentGroupId === app.appID) &&
          !a.archived &&
          !workspace.deletedKnowledgeGraphs.has(a.appID)
      )
    )
      return failure(409, "Archive this space's sub-spaces first")
  }
  if (app.archived !== archive) {
    app.archived = archive
    app.archivedAt = archive ? workspaceNow() : undefined
  }
  return undefined
}

function setSpaceArchived(appID: string, archive: boolean) {
  const { app, error } = ownedApp(appID)
  if (error) return error
  if (app.kind !== "graph") return failure(400, "Only spaces can be archived")
  const changed = app.archived !== archive
  const refused = applySpaceArchived(app, archive)
  if (refused) return refused
  return {
    space: {
      appID: app.appID,
      kgID: app.kgID,
      name: app.name,
      slug: app.slug || app.appID,
      archived: app.archived,
      archivedAt: app.archivedAt ?? null,
      changed,
    },
  }
}

const graphKeyResponse = (key: (typeof workspace.graphKeys)[number]) => ({
  keyID: key.keyID,
  name: key.name,
  tools: key.tools,
  createdAt: key.createdAt,
})

function keyThreads(key: (typeof workspace.graphKeys)[number]) {
  const names = [...new Set([...key.read, ...key.write])]
  return {
    threads: names.map((name) => ({
      threadId: `thread-${slugifyHandle(name)}`,
      label: name,
      canRead: key.read.includes(name),
      canWrite: key.write.includes(name),
    })),
  }
}

const threadNames = (value: unknown) =>
  Array.isArray(value)
    ? [...new Set(value.map((v) => String(v).trim()).filter(Boolean))]
    : []

// The Spaces of the account a call acts as: another signed-in account
// (?simAccounts=1) sees its own; null is that account's simulated failure.
function graphsActingAs(headers: Record<string, string> | undefined) {
  const actingAs = headers?.[SIMULATOR_UID_HEADER]
  if (actingAs && actingAs !== SIMULATOR_USER_ID)
    return simulatorSecondaryKnowledgeGraphs(actingAs)
  return accessibleKnowledgeGraphs()
}

export const workspaceGraphRoutes: SimulatorRoute[] = [
  // ----- developer apps -----
  route("GET", "/api/v5/admin/apps", ({ query }) => {
    const company = query.get("company")
    return {
      apps: workspace.apps
        .filter((a) => a.kind === "app")
        .filter((a) => !company || a.companyId === company)
        .map(appResponse),
    }
  }),
  route("POST", "/api/v5/admin/apps", ({ body }) => {
    const name = text(body.name)
    if (!name) return failure(422, "App name is required")
    const app = newApp({
      name,
      kind: "app",
      enabled: false,
      companyId: text(body.companyId),
    })
    workspace.apps.push(app)
    return appResponse(app)
  }),
  route("PATCH", "/api/v5/admin/apps/:appId", ({ params, body }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    const name = body.name === undefined ? undefined : text(body.name)
    if (name === "") return failure(422, "Name is required")
    // The archive transition goes first: a refused archive must leave the
    // other fields of the same request unapplied. Every archive request on a
    // Space goes through the archive rules, a repeat included (a deleted
    // Space is 404 either way, as on the dedicated routes); an app is only
    // delisted.
    if (typeof body.archived === "boolean") {
      if (app.kind === "graph") {
        const refused = applySpaceArchived(app, body.archived)
        if (refused) return refused
      } else if (body.archived !== app.archived) {
        app.archived = body.archived
        app.archivedAt = body.archived ? workspaceNow() : undefined
      }
    }
    if (name) app.name = name
    if (typeof body.enabled === "boolean") app.enabled = body.enabled
    for (const field of METADATA_FIELDS) {
      if (typeof body[field] === "string")
        app.metadata[field] = (body[field] as string).trim()
    }
    return appResponse(app)
  }),
  route("DELETE", "/api/v5/admin/apps/:appId", ({ params }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    removeApp(app.appID)
    return { ok: true, appID: app.appID }
  }),
  route("PATCH", "/api/v5/admin/apps/:appId/slug", ({ params, body }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    const slug = slugifyHandle(text(body.slug))
    if (!slug) return failure(422, "Use letters, numbers or dashes")
    const clash = workspace.apps.some(
      (a) =>
        a.appID !== app.appID &&
        a.companyId === app.companyId &&
        a.slug === slug
    )
    if (clash) return failure(409, `${slug} is already used by another Space`)
    const parentPath = app.path.includes("/")
      ? app.path.slice(0, app.path.lastIndexOf("/") + 1)
      : ""
    app.slug = slug
    app.path = `${parentPath}${slug}`
    return { appID: app.appID, slug }
  }),
  route("POST", "/api/v5/admin/apps/:appId/transfer/cancel", ({ params }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    if (!workspace.outgoingTransfers[app.appID])
      return failure(404, "No pending transfer for this Space")
    delete workspace.outgoingTransfers[app.appID]
    return { ok: true, appID: app.appID }
  }),
  route("POST", "/api/v5/admin/apps/:appId/transfer", ({ params, body }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    const companyId = text(body.targetCompanyId)
    const companySlug = text(body.targetCompanySlug).replace(/^@/, "")
    const target = text(body.target)
    let transfer: { targetUsername: string; targetType: string; name: string }
    if (companyId || companySlug) {
      const company =
        (companyId && findCompany(companyId)) ||
        workspace.companies.find((c) => c.slug === companySlug) ||
        SIM_DIRECTORY_COMPANIES.find(
          (c) => c.id === companyId || c.slug === companySlug
        )
      if (!company) return failure(404, "No company with that handle")
      if (company.id === app.companyId)
        return failure(409, "This Space already belongs to that company")
      transfer = {
        targetUsername: company.slug,
        targetType: "company",
        name: company.name,
      }
    } else {
      const person = target ? findPerson(target) : undefined
      if (!target) return failure(422, "Enter a @handle or email")
      if (!person) return failure(404, `No Ditto account matches ${target}`)
      transfer = {
        targetUsername: person.username,
        targetType: "user",
        name: "",
      }
    }
    const record = {
      transferId: 600 + nextWorkspaceId(),
      appID: app.appID,
      targetUsername: transfer.targetUsername,
      targetType: transfer.targetType,
      companyName: transfer.name,
      expiresAt: workspaceNow(7),
    }
    workspace.outgoingTransfers[app.appID] = record
    return { ok: true, ...record }
  }),
  route("GET", "/api/v5/admin/apps/:appId/publish-request", ({ params }) => {
    const request = workspace.publishRequests[params.appId]
    return request ? { ...request } : failure(404, "not found")
  }),
  route(
    "POST",
    "/api/v5/admin/apps/:appId/publish-request",
    ({ params, body }) => {
      const { app, error } = ownedApp(params.appId)
      if (error) return error
      const name = text(body.name) || app.name
      const request = {
        appId: app.appID,
        name,
        tagline: text(body.tagline),
        description: text(body.description),
        iconUrl: text(body.iconURL),
        status: "pending",
        reviewNotes: "",
        requestedAt: workspaceNow(),
        reviewedAt: null,
      }
      workspace.publishRequests[app.appID] = request
      return { ...request }
    }
  ),

  // ----- graph keys -----
  route("POST", "/api/v5/admin/apps/:appId/graph-key", ({ params, body }) => {
    const app = findApp(params.appId)
    if (!app) return failure(404, "Space not found")
    const keyID = 300 + nextWorkspaceId()
    const tools = threadNames(body.tools)
    const key = {
      keyID,
      appID: app.appID,
      name: text(body.name) || `${app.name} key`,
      tools: tools.length > 0 ? tools : null,
      createdAt: workspaceNow(),
      read: [],
      write: [],
    }
    workspace.graphKeys.push(key)
    return {
      apiKey: `ditto_gk_${app.appID.replace(/[^a-z0-9]/gi, "")}_${keyID}x7Qm2`,
      keyID,
      name: key.name,
      appID: app.appID,
      alias: app.slug || app.appID,
      kgID: app.kgID,
      createdAt: key.createdAt,
    }
  }),
  route("GET", "/api/v5/admin/apps/:appId/graph-keys", ({ params }) => ({
    keys: workspace.graphKeys
      .filter((k) => k.appID === params.appId)
      .map(graphKeyResponse),
  })),
  route(
    "DELETE",
    "/api/v5/admin/apps/:appId/graph-keys/:keyId",
    ({ params }) => {
      const keyID = Number(params.keyId)
      const key = workspace.graphKeys.find(
        (k) => k.appID === params.appId && k.keyID === keyID
      )
      if (!key) return failure(404, "Key not found")
      workspace.graphKeys = workspace.graphKeys.filter((k) => k !== key)
      return { ok: true, keyID }
    }
  ),
  route(
    "GET",
    "/api/v5/admin/apps/:appId/graph-keys/:keyId/threads",
    ({ params }) => {
      const key = workspace.graphKeys.find(
        (k) => k.appID === params.appId && k.keyID === Number(params.keyId)
      )
      return key ? keyThreads(key) : failure(404, "Key not found")
    }
  ),
  route(
    "PUT",
    "/api/v5/admin/apps/:appId/graph-keys/:keyId/threads",
    ({ params, body }) => {
      const key = workspace.graphKeys.find(
        (k) => k.appID === params.appId && k.keyID === Number(params.keyId)
      )
      if (!key) return failure(404, "Key not found")
      key.read = threadNames(body.read)
      key.write = threadNames(body.write)
      return keyThreads(key)
    }
  ),
  route("PATCH", "/api/v5/admin/keys/:keyId/tools", ({ params, body }) => {
    const keyID = Number(params.keyId)
    const key = workspace.graphKeys.find((k) => k.keyID === keyID)
    if (!key) return failure(404, "Key not found")
    const tools = threadNames(body.tools)
    key.tools = tools.length > 0 ? tools : null
    return { keyID, tools: key.tools }
  }),

  // ----- archivable Spaces (backend docs/space-archive.md) -----
  route("GET", "/api/v5/graphs/archived", () => ({
    // Only Spaces the simulated user can read: personal ones, and those of
    // companies they belong to.
    spaces: workspace.apps
      .filter(
        (a) =>
          a.kind === "graph" &&
          a.archived &&
          !workspace.deletedKnowledgeGraphs.has(a.appID) &&
          (!a.companyId || !!findCompany(a.companyId))
      )
      .map(archivedSpaceResponse),
  })),
  route("POST", "/api/v5/graphs/:appId/archive", ({ params }) =>
    setSpaceArchived(params.appId, true)
  ),
  route("POST", "/api/v5/graphs/:appId/unarchive", ({ params }) =>
    setSpaceArchived(params.appId, false)
  ),

  // ----- dedicated graphs -----
  route("GET", "/api/v5/graphs", () => ({
    graphs: workspace.apps
      .filter((a) => a.kind === "graph" && !a.companyId)
      .map(appResponse),
  })),
  route("POST", "/api/v5/graphs", ({ body }) => {
    const name = text(body.name)
    if (!name) return failure(422, "Space name is required")
    const description = text(body.description)
    let companyId = text(body.companyId)
    if (companyId) {
      const company = findCompany(companyId)
      if (!company) return failure(404, "Company not found")
      if (!isManager(company))
        return failure(403, "Only company managers can add Spaces")
    }
    const parentAlias = text(body.parent)
    const parentGroupId = text(body.parentGroupId)
    let parent = parentGroupId ? findApp(parentGroupId) : undefined
    if (!parent && parentAlias) {
      const graphMatch = accessibleKnowledgeGraphs().find(
        (g) => g.alias === parentAlias || g.appID === parentAlias
      )
      if (graphMatch?.appID) parent = findApp(graphMatch.appID)
    }
    if (parent?.companyId) {
      if (companyId && companyId !== parent.companyId) {
        return failure(400, "Parent Space belongs to a different company")
      }
      if (!companyId) {
        const parentCompany = findCompany(parent.companyId)
        if (!parentCompany || !isManager(parentCompany))
          return failure(403, "Only company managers can add Spaces")
        companyId = parent.companyId
      }
    }
    const app = newApp({
      name,
      companyId,
      parentAppID: text(body.parentAppID) || (parent ? parent.appID : ""),
      parentGroupId: parent ? parent.appID : "",
    })
    if (description) {
      app.metadata.description = description
    }
    if (parent && !parent.isMain)
      app.path = `${parent.path || parent.slug}/${app.slug}`
    workspace.apps.push(app)
    const resolvedAlias =
      accessibleKnowledgeGraphs().find((g) => g.appID === app.appID)?.alias ||
      app.appID
    return {
      ...appResponse(app),
      alias: resolvedAlias,
      description: app.metadata.description,
      mainAgentID: `main:${app.kgID}`,
      parentGroupId: app.parentGroupId,
      ownerCompanyID: app.companyId,
    }
  }),
  route("POST", "/api/v5/graphs/:appId/promote", ({ params, body }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    if (app.kind === "app") return failure(409, "This Space is already an app")
    const company = findCompany(text(body.companyId))
    if (!company) return failure(422, "Choose a company for the app")
    if (!isManager(company))
      return failure(403, "Only company managers can add apps")
    app.kind = "app"
    app.companyId = company.id
    app.isMain = false
    return { appID: app.appID, name: app.name, kind: app.kind }
  }),
  // Omni Aura's own share list stays with the legacy handler; every other
  // graph keeps its shares here.
  route("GET", "/api/v5/graphs/:appId/settings", ({ params }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    const current = workspace.spacePrivacySettings[app.appID] ?? {
      adminCanViewPrivateThreads: false,
      privateMemberThreads: false,
    }
    return {
      appId: app.appID,
      adminCanViewPrivateThreads: current.adminCanViewPrivateThreads,
      privateMemberThreads: current.privateMemberThreads,
    }
  }),
  route("PATCH", "/api/v5/graphs/:appId/settings", ({ params, body }) => {
    const { app, error } = ownedApp(params.appId)
    if (error) return error
    const current = workspace.spacePrivacySettings[app.appID] ?? {
      adminCanViewPrivateThreads: false,
      privateMemberThreads: false,
    }
    const next = {
      adminCanViewPrivateThreads:
        typeof body.adminCanViewPrivateThreads === "boolean"
          ? body.adminCanViewPrivateThreads
          : current.adminCanViewPrivateThreads,
      privateMemberThreads:
        typeof body.privateMemberThreads === "boolean"
          ? body.privateMemberThreads
          : current.privateMemberThreads,
    }
    workspace.spacePrivacySettings[app.appID] = next
    return {
      appId: app.appID,
      adminCanViewPrivateThreads: next.adminCanViewPrivateThreads,
      privateMemberThreads: next.privateMemberThreads,
    }
  }),
  route("GET", "/api/v5/graphs/:appId/shares", ({ params }) => ({
    shares: workspace.graphShares[params.appId] ?? [],
  })),
  route("POST", "/api/v5/graphs/:appId/shares", ({ params, body }) => {
    const app = findApp(params.appId)
    if (!app) return failure(404, "Space not found")
    const role = text(body.role) || "viewer"
    const shares = (workspace.graphShares[app.appID] ??= [])
    const companyId = text(body.companyId)
    let subject: {
      subjectType: string
      subjectId: string
      subjectEmail: string
      subjectUsername: string
      subjectName: string
    }
    if (companyId) {
      const company =
        findCompany(companyId) ||
        SIM_DIRECTORY_COMPANIES.find((c) => c.id === companyId)
      if (!company) return failure(404, "Company not found")
      subject = {
        subjectType: "company",
        subjectId: company.id,
        subjectEmail: "",
        subjectUsername: company.slug,
        subjectName: company.name,
      }
    } else {
      const lookup =
        text(body.userUsername) || text(body.userEmail) || text(body.userUid)
      const person =
        SIM_PEOPLE.find((p) => p.uid === text(body.userUid)) ||
        (lookup ? findPerson(lookup) : undefined)
      if (!person && !text(body.userEmail))
        return failure(404, "No Ditto account matches that handle")
      subject = person
        ? {
            subjectType: "user",
            subjectId: person.uid,
            subjectEmail: person.email,
            subjectUsername: person.username,
            subjectName: person.name,
          }
        : {
            subjectType: "user",
            subjectId: `sim-guest-${nextWorkspaceId()}`,
            subjectEmail: text(body.userEmail),
            subjectUsername: "",
            subjectName: "",
          }
    }
    const existing = shares.find(
      (s) =>
        s.subjectType === subject.subjectType &&
        s.subjectId === subject.subjectId
    )
    if (existing) {
      existing.role = role
      return { ...existing }
    }
    const share = { id: `sim-share-${nextWorkspaceId()}`, role, ...subject }
    shares.push(share)
    return { ...share }
  }),
  route("DELETE", "/api/v5/graphs/:appId/shares/:shareId", ({ params }) => {
    const shares = workspace.graphShares[params.appId] ?? []
    if (!shares.some((s) => s.id === params.shareId))
      return failure(404, "Share not found")
    workspace.graphShares[params.appId] = shares.filter(
      (s) => s.id !== params.shareId
    )
    return noContent()
  }),

  // ----- space-shared custom MCP connections -----
  route("GET", "/api/v5/graphs/:appId/mcp-servers", ({ params, headers }) => {
    const access = spaceMemberForMcp(params.appId, headers)
    if (access.error) return access.error
    const { app, uid, canManage } = access
    const list = workspace.spaceMcpServers[app.appID] ?? []
    return {
      spaceAppId: app.appID,
      spaceKgId: app.kgID,
      spaceName: app.name,
      spaceSlug: app.slug,
      canShare: canManage && !app.archived,
      servers: list.map((s) => ({
        ...s,
        canRevoke: canManage && s.ownerUid === uid,
      })),
    }
  }),
  route(
    "GET",
    "/api/v5/graphs/:appId/mcp-servers/:serverId/tools",
    ({ params, headers }) => {
      const access = spaceMemberForMcp(params.appId, headers)
      if (access.error) return access.error
      const list = workspace.spaceMcpServers[access.app.appID] ?? []
      if (!list.some((s) => s.serverId === params.serverId)) {
        return failure(404, "Shared MCP connection not found")
      }
      return {
        serverId: params.serverId,
        tools: [
          {
            name: "send_task",
            description: "Dispatch a task to the shared MCP server.",
          },
        ],
      }
    }
  ),
  route(
    "POST",
    "/api/v5/graphs/:appId/mcp-servers",
    ({ params, body, headers }) => {
      const access = spaceMemberForMcp(params.appId, headers)
      if (access.error) return access.error
      if (!access.canManage) {
        return failure(403, "Only Space managers can share MCP connections")
      }
      if (access.app.archived) {
        return failure(409, "Space is archived")
      }
      const serverId = text(
        (body as Record<string, unknown> | undefined)?.serverId
      )
      if (!serverId) return failure(400, "serverId is required")
      const appId = access.app.appID
      const list = workspace.spaceMcpServers[appId] ?? []
      const existing = list.find((s) => s.serverId === serverId)
      if (existing) {
        if (existing.ownerUid !== access.uid) {
          return failure(
            403,
            "Only the owner of this MCP connection can share it"
          )
        }
        return {
          server: {
            ...existing,
            canRevoke: access.canManage && existing.ownerUid === access.uid,
          },
        }
      }
      const created = {
        grantId: `sim-mcp-grant-${nextWorkspaceId()}`,
        spaceAppId: appId,
        spaceKgId: access.app.kgID,
        serverId,
        name: serverId,
        description: "",
        prefix: serverId,
        ownerUid: access.uid,
        sharedByHandle: "you",
        sharedByName: "You",
        enabled: true,
        authType: "",
        oauthStatus: "",
        canRevoke: true,
        createdAt: workspaceNow(),
      }
      workspace.spaceMcpServers[appId] = [...list, created]
      return { server: { ...created } }
    }
  ),
  route(
    "DELETE",
    "/api/v5/graphs/:appId/mcp-servers/:serverId",
    ({ params, headers }) => {
      const access = spaceMemberForMcp(params.appId, headers)
      if (access.error) return access.error
      if (!access.canManage) {
        return failure(403, "Only Space managers can revoke MCP connections")
      }
      const appId = access.app.appID
      const list = workspace.spaceMcpServers[appId] ?? []
      const target = list.find((s) => s.serverId === params.serverId)
      if (!target) {
        return failure(404, "Shared MCP connection not found")
      }
      if (target.ownerUid !== access.uid) {
        return failure(
          403,
          "Only the owner of this MCP connection can revoke its share"
        )
      }
      workspace.spaceMcpServers[appId] = list.filter(
        (s) => s.serverId !== params.serverId
      )
      return { revoked: true, serverId: params.serverId }
    }
  ),

  // ----- incoming graph transfers -----
  route("GET", "/api/v5/graph-transfers/incoming", () => ({
    transfers: workspace.incomingTransfers.map((t) => ({ ...t })),
  })),
  route("POST", "/api/v5/graph-transfers/:transferId/accept", ({ params }) => {
    const transferId = Number(params.transferId)
    const transfer = workspace.incomingTransfers.find(
      (t) => t.transferId === transferId
    )
    if (!transfer) return failure(404, "Transfer not found")
    workspace.incomingTransfers = workspace.incomingTransfers.filter(
      (t) => t !== transfer
    )
    if (!findApp(transfer.appID)) {
      const slug = slugifyHandle(transfer.graphName) || transfer.appID
      workspace.apps.push({
        ...newApp({ name: transfer.graphName }),
        appID: transfer.appID,
        kgID: `app_${transfer.appID.replace(/-/g, "_")}_sim_user_priya`,
        slug,
        path: slug,
      })
    }
    return { ok: true, appID: transfer.appID }
  }),
  route("POST", "/api/v5/graph-transfers/:transferId/decline", ({ params }) => {
    const transferId = Number(params.transferId)
    const transfer = workspace.incomingTransfers.find(
      (t) => t.transferId === transferId
    )
    if (!transfer) return failure(404, "Transfer not found")
    workspace.incomingTransfers = workspace.incomingTransfers.filter(
      (t) => t !== transfer
    )
    return { ok: true, appID: transfer.appID }
  }),

  // ----- Memories picker -----
  route("GET", "/api/v5/knowledge-graphs", ({ headers }) => {
    const graphs = graphsActingAs(headers)
    return graphs
      ? { knowledgeGraphs: graphs }
      : failure(500, "Simulated failure")
  }),
  route("GET", "/api/v5/knowledge-graphs/resolve", ({ headers, query }) => {
    const alias = (query.get("alias") ?? "").trim().replace(/^@/, "")
    const lower = alias.toLowerCase()
    const graphs = graphsActingAs(headers)
    if (!graphs) return failure(500, "Simulated failure")
    const match =
      graphs.find((g) => g.alias === alias) ??
      graphs.find((g) => g.alias.toLowerCase() === lower || g.kgID === alias)
    return match ?? failure(404, "No Space matches that address")
  }),
  route("DELETE", "/api/v5/knowledge-graphs/:appID", ({ headers, params }) => {
    const graphs = graphsActingAs(headers)
    if (!graphs) return failure(500, "Simulated failure")
    const known = graphs.some((g) => g.appID === params.appID && !g.isMain)
    if (!known) return failure(404, "Space not found")
    workspace.deletedKnowledgeGraphs.add(params.appID)
    return { ok: true }
  }),
]
