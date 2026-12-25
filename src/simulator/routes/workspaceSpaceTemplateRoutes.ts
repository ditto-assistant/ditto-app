/**
 * Space templates (DITTO-1589): the Templates section of Settings → Spaces &
 * sharing. Three seeds cover the states the app draws: a private template of
 * the Research Space, one Omni Aura shares with its members (from the ditto
 * Space), and a retired one from Writing. Spawning makes a real Space in
 * workspaceState, so it shows up in the Space switcher and can be switched
 * into. Put "sk-" in a template's name or description to see the secret
 * refusal.
 */
import { isAgentTeamLaw } from "../scenarios/agentTeam"
import { isShareMemoryScenario } from "../scenarios/shareMemory"
import { failure, reply, route, type SimulatorRoute } from "./router"
import { newApp } from "./workspaceGraphRoutes"
import {
  findApp,
  findCompany,
  isManager,
  type SimApp,
  workspace,
  workspaceNow,
} from "./workspaceState"

type Visibility = "private" | "company"

interface SimTemplateContent {
  agents: Array<{
    key: string
    name: string
    model: string
    toolAccess: "all" | "limited"
    toolCount: number
    approvalToolCount: number
    noteCount: number
    safetyRuleCount: number
    instructions: { title: string }[]
  }>
  docs: Array<{
    key: string
    path: string
    title: string
    type: "markdown" | "html" | "csv"
    bytes: number
    agentName: string
    excerpt: string
  }>
  workflows: Array<{
    key: string
    name: string
    description: string
    stepCount: number
  }>
  schedules: Array<{
    key: string
    name: string
    workflowName: string
    trigger: "cron" | "once"
    cronExpr: string
    timezone: string
    runAt: string | null
    startsPaused: true
  }>
  connectorRequirements: Array<{
    kind: "composio" | "connection"
    app: string
    label: string
    tools: string[]
    usedBy: { kind: "agent" | "workflow" | "schedule"; name: string }[]
  }>
}

interface SimTemplate {
  id: string
  sourceAppID: string
  name: string
  description: string
  visibility: Visibility
  companyId: string
  latestVersion: number
  retired: boolean
  updatedAt: string
  content: SimTemplateContent
}

const EXCLUDED = [
  {
    kind: "memories",
    count: 214,
    reason: "Memories stay in the original Space.",
  },
  {
    kind: "conversations",
    count: 38,
    reason: "Chats and their messages are never copied.",
  },
  {
    kind: "members",
    count: 3,
    reason: "Access starts fresh: only you can see the new Space.",
  },
  {
    kind: "connections",
    count: 2,
    reason: "Each person connects their own accounts.",
  },
]

const researchContent = (): SimTemplateContent => ({
  agents: [
    {
      key: "agent-1",
      name: "Research lead",
      model: "claude-sonnet-5-5",
      toolAccess: "limited",
      toolCount: 6,
      approvalToolCount: 1,
      noteCount: 4,
      safetyRuleCount: 2,
      instructions: [{ title: "Cite every source" }, { title: "House style" }],
    },
    {
      key: "agent-2",
      name: "Summarizer",
      model: "claude-haiku-5-5",
      toolAccess: "all",
      toolCount: 0,
      approvalToolCount: 0,
      noteCount: 1,
      safetyRuleCount: 0,
      instructions: [],
    },
  ],
  docs: [
    {
      key: "doc-1",
      path: "briefs/README.md",
      title: "How we run research",
      type: "markdown",
      bytes: 4812,
      agentName: "Research lead",
      excerpt:
        "Start every brief with the question, the deadline and who asked. Keep sources in the table below.",
    },
    {
      key: "doc-2",
      path: "sources.csv",
      title: "Source tracker",
      type: "csv",
      bytes: 1290,
      agentName: "Research lead",
      excerpt: "source,url,checked_on,notes",
    },
  ],
  workflows: [
    {
      key: "wf-1",
      name: "Weekly research digest",
      description: "Collects new sources and drafts a digest for review.",
      stepCount: 4,
    },
  ],
  schedules: [
    {
      key: "sched-1",
      name: "Monday digest",
      workflowName: "Weekly research digest",
      trigger: "cron",
      cronExpr: "0 9 * * 1",
      timezone: "America/New_York",
      runAt: null,
      startsPaused: true,
    },
  ],
  connectorRequirements: [
    {
      kind: "composio",
      app: "notion",
      label: "Notion",
      tools: ["composio__notion__search_pages"],
      usedBy: [
        { kind: "agent", name: "Research lead" },
        { kind: "workflow", name: "Weekly research digest" },
      ],
    },
  ],
})

const onboardingContent = (): SimTemplateContent => ({
  agents: [
    {
      key: "agent-1",
      name: "Onboarding guide",
      model: "claude-sonnet-5-5",
      toolAccess: "limited",
      toolCount: 4,
      approvalToolCount: 2,
      noteCount: 6,
      safetyRuleCount: 3,
      instructions: [{ title: "Welcome checklist" }],
    },
  ],
  docs: [
    {
      key: "doc-1",
      path: "playbook.md",
      title: "Customer onboarding playbook",
      type: "markdown",
      bytes: 9216,
      agentName: "Onboarding guide",
      excerpt:
        "Day one: kickoff call and shared channel. Day three: first data import. Week two: review goals together.",
    },
  ],
  workflows: [
    {
      key: "wf-1",
      name: "Kickoff follow-up",
      description: "Sends the recap and next steps after a kickoff call.",
      stepCount: 3,
    },
  ],
  schedules: [
    {
      key: "sched-1",
      name: "Check in after two weeks",
      workflowName: "Kickoff follow-up",
      trigger: "once",
      cronExpr: "",
      timezone: "America/New_York",
      runAt: "2026-11-23T15:00:00Z",
      startsPaused: true,
    },
  ],
  connectorRequirements: [
    {
      kind: "composio",
      app: "gmail",
      label: "Gmail",
      tools: ["composio__gmail__send_email"],
      usedBy: [{ kind: "workflow", name: "Kickoff follow-up" }],
    },
    {
      kind: "composio",
      app: "googlecalendar",
      label: "Google Calendar",
      tools: ["composio__googlecalendar__find_event"],
      usedBy: [{ kind: "agent", name: "Onboarding guide" }],
    },
  ],
})

const plainContent = (): SimTemplateContent => ({
  agents: [
    {
      key: "agent-1",
      name: "Assistant",
      model: "claude-sonnet-5-5",
      toolAccess: "all",
      toolCount: 0,
      approvalToolCount: 0,
      noteCount: 0,
      safetyRuleCount: 0,
      instructions: [],
    },
  ],
  docs: [],
  workflows: [],
  schedules: [],
  connectorRequirements: [],
})

/** The law firm's template: every client Space starts from it. */
const newClientContent = (): SimTemplateContent => {
  const agent = (key: string, name: string, title: string) => ({
    key,
    name,
    model: "auto",
    toolAccess: "limited" as const,
    toolCount: 5,
    approvalToolCount: 1,
    noteCount: 2,
    safetyRuleCount: 2,
    instructions: [{ title }],
  })
  const doc = (key: string, path: string, title: string, excerpt: string) => ({
    key,
    path,
    title,
    type: "markdown" as const,
    bytes: 3100,
    agentName: "Matter lead",
    excerpt,
  })
  return {
    agents: [
      agent("agent-1", "Matter lead", "How we run a matter"),
      agent("agent-2", "Contract review", "Clauses to flag"),
      agent("agent-3", "Deadline tracker", "Court and notice dates"),
      agent("agent-4", "Client updates", "House tone"),
    ],
    docs: [
      doc(
        "doc-1",
        "intake.md",
        "Intake checklist",
        "Conflict check, engagement letter, key dates."
      ),
      doc(
        "doc-2",
        "review.md",
        "Contract review guide",
        "Flag renewal, liability and termination clauses first."
      ),
    ],
    workflows: [
      {
        key: "wf-1",
        name: "Weekly client update",
        description: "Drafts the client's update for a lawyer to review.",
        stepCount: 3,
      },
    ],
    schedules: [],
    connectorRequirements: [],
  }
}

const seedTemplates = (): SimTemplate[] =>
  isAgentTeamLaw()
    ? [
        {
          id: "sim-template-new-client",
          sourceAppID: "sim-law-client-template",
          name: "New client",
          description: "Four agents, the intake checklist and a weekly update.",
          visibility: "company",
          companyId: "sim-company",
          latestVersion: 4,
          retired: false,
          updatedAt: "2026-12-14T09:00:00.000Z",
          content: newClientContent(),
        },
      ]
    : defaultTemplates()

const defaultTemplates = (): SimTemplate[] => [
  {
    id: "sim-template-research",
    sourceAppID: "sim-research",
    name: "Research desk",
    description: "Two research agents, the house style and a weekly digest.",
    visibility: "private",
    companyId: "",
    latestVersion: 2,
    retired: false,
    updatedAt: "2026-09-24T09:00:00.000Z",
    content: researchContent(),
  },
  {
    id: "sim-template-onboarding",
    sourceAppID: "ditto",
    name: "Customer onboarding",
    description: "The playbook, a guide agent and the kickoff follow-up.",
    visibility: "company",
    companyId: "sim-company",
    latestVersion: 3,
    retired: false,
    updatedAt: "2026-09-25T09:00:00.000Z",
    content: onboardingContent(),
  },
  {
    id: "sim-template-writing",
    sourceAppID: "sim-writing",
    name: "Writing room",
    description: "A drafting agent and an editing checklist.",
    visibility: "private",
    companyId: "",
    latestVersion: 1,
    retired: true,
    updatedAt: "2026-09-17T09:00:00.000Z",
    content: plainContent(),
  },
]

let templates = seedTemplates()
let templateCounter = 0
/** Spawns by Idempotency-Key, as the backend's ledger replays them. */
let spawns = new Map<string, { fingerprint: string; result: unknown }>()

/** Restore the seeds (tests). */
export function resetSpaceTemplateSimulatorState(): void {
  templates = seedTemplates()
  templateCounter = 0
  spawns = new Map()
}

const coded = (
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {}
) => reply({ message, code, status, ref: `sim-${code}`, ...extra }, status)

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "")

/** Can the simulator user publish or retire templates of this Space? */
function manageable(app: SimApp | undefined): app is SimApp {
  if (!app || app.kind !== "graph") return false
  if (!app.companyId) return true
  const company = findCompany(app.companyId)
  return !!company && isManager(company)
}

function summary(template: SimTemplate) {
  const source = findApp(template.sourceAppID)
  const canManage = manageable(source)
  const sourceArchived = !!source?.archived
  const company = template.companyId ? findCompany(template.companyId) : null
  const c = template.content
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    visibility: template.visibility,
    companyId: template.companyId,
    // The share-memory demo video shows this list; keep it to fictional names.
    companyName: isShareMemoryScenario()
      ? "Northstar Labs"
      : (company?.name ?? ""),
    latestVersion: template.latestVersion,
    canManage,
    ...(canManage && source
      ? { sourceSpace: { appID: source.appID, name: source.name } }
      : {}),
    sourceArchived,
    retired: template.retired,
    spawnable: !template.retired && !sourceArchived && !!source,
    counts: {
      agents: c.agents.length,
      docs: c.docs.length,
      workflows: c.workflows.length,
      schedules: c.schedules.length,
      connectorRequirements: c.connectorRequirements.length,
    },
    updatedAt: template.updatedAt,
  }
}

function preview(template: SimTemplate) {
  const source = findApp(template.sourceAppID)
  return {
    template: summary(template),
    version: template.latestVersion,
    publishedAt: template.updatedAt,
    manifestSha256: `sim${template.id.length}${template.latestVersion}`.padEnd(
      64,
      "0"
    ),
    space: {
      name: source?.name ?? template.name,
      description: source?.metadata.description || template.description,
    },
    ...template.content,
    excluded: EXCLUDED,
  }
}

// A template whose source is gone is gone too (the backend deletes it with
// its source), for the list, the preview and spawn alike.
const visibleTemplate = (id: string) =>
  templates.find(
    (template) =>
      template.id === id &&
      !!findApp(template.sourceAppID) &&
      (manageable(findApp(template.sourceAppID)) || !template.retired)
  )

const secretFindings = (name: string, description: string) =>
  [
    // Key-shaped tokens only ("sk-live-…"), never prose like "Risk-free".
    /(^|[^a-z0-9])sk-[a-z0-9]/i.test(name)
      ? { path: "space.name", rules: ["api_key"] }
      : null,
    /(^|[^a-z0-9])sk-[a-z0-9]/i.test(description)
      ? { path: "space.description", rules: ["api_key"] }
      : null,
  ].filter(Boolean)

export const workspaceSpaceTemplateRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/space-templates", () => ({
    // A template whose source is gone is gone too (the backend deletes it
    // with its source).
    templates: templates
      .filter((t) => !!findApp(t.sourceAppID))
      .filter((t) => manageable(findApp(t.sourceAppID)) || !t.retired)
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(summary),
  })),
  route("GET", "/api/v5/space-templates/:id", ({ params }) => {
    const template = visibleTemplate(params.id)
    if (!template) return coded(404, "template_not_found", "template not found")
    return preview(template)
  }),
  route("POST", "/api/v5/space-templates", ({ body }) => {
    const app = findApp(text(body.spaceAppId))
    if (!manageable(app))
      return coded(404, "template_not_found", "space not manageable")
    if (app.archived)
      return coded(409, "template_source_archived", "space is archived")
    const visibility: Visibility =
      body.visibility === "company" ? "company" : "private"
    if (visibility === "company" && !app.companyId)
      return coded(
        409,
        "template_company_visibility_unavailable",
        "company visibility needs an organization space"
      )
    const existing = templates.find((t) => t.sourceAppID === app.appID)
    const name = text(body.name) || existing?.name || app.name
    const description =
      typeof body.description === "string"
        ? body.description.trim()
        : (existing?.description ?? "")
    const findings = secretFindings(name, description)
    if (findings.length > 0)
      return coded(
        422,
        "template_contains_secret",
        "the manifest holds text that looks like a secret",
        { params: { findings } }
      )

    const draft: SimTemplate = existing
      ? { ...existing, name, description, visibility }
      : {
          id: "",
          sourceAppID: app.appID,
          name,
          description,
          visibility,
          companyId: "",
          latestVersion: 0,
          retired: false,
          updatedAt: workspaceNow(),
          content: plainContent(),
        }
    draft.companyId = visibility === "company" ? app.companyId : ""

    const unchanged =
      !!existing &&
      !existing.retired &&
      existing.name === name &&
      existing.description === description &&
      existing.visibility === visibility &&
      existing.companyId === draft.companyId
    if (body.dryRun === true) {
      return {
        dryRun: true,
        unchanged,
        // What the publish would produce: publishing restores a retired
        // template.
        preview: preview({
          ...draft,
          retired: false,
          latestVersion: unchanged
            ? draft.latestVersion
            : draft.latestVersion + 1,
        }),
      }
    }
    let saved: SimTemplate
    if (existing) {
      if (!unchanged) {
        existing.name = name
        existing.description = description
        existing.visibility = visibility
        existing.companyId = draft.companyId
        existing.latestVersion += 1
        existing.retired = false
        existing.updatedAt = workspaceNow()
      }
      saved = existing
    } else {
      templateCounter += 1
      saved = {
        ...draft,
        id: `sim-template-new-${templateCounter}`,
        latestVersion: 1,
      }
      templates.push(saved)
    }
    return {
      dryRun: false,
      template: summary(saved),
      version: saved.latestVersion,
      unchanged,
      preview: preview(saved),
    }
  }),
  route("DELETE", "/api/v5/space-templates/:id", ({ params }) => {
    const template = templates.find((t) => t.id === params.id)
    if (!template || !manageable(findApp(template.sourceAppID)))
      return coded(404, "template_not_found", "template not found")
    template.retired = true
    template.updatedAt = workspaceNow()
    return { template: summary(template) }
  }),
  route(
    "POST",
    "/api/v5/space-templates/:id/spawn",
    ({ params, body, headers }) => {
      const key = headers?.["idempotency-key"]?.trim() ?? ""
      if (!key)
        return coded(
          400,
          "idempotency_key_required",
          "idempotency key required"
        )
      // The request as asked (0 = latest), like the backend: a retry after a
      // republish is the same request.
      const asked =
        typeof body.version === "number" && body.version > 0 ? body.version : 0
      const fingerprint = JSON.stringify([
        params.id,
        text(body.name),
        text(body.companyId),
        asked,
      ])
      // A retry of a committed spawn replays it before anything that could
      // now fail it (a retired, unshared or deleted template); a different
      // request under the key is refused.
      const prior = spawns.get(key)
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          return coded(409, "idempotency_conflict", "idempotency key reused")
        return { ...(prior.result as Record<string, unknown>), replayed: true }
      }
      const template = visibleTemplate(params.id)
      if (!template)
        return coded(404, "template_not_found", "template not found")
      const requested = asked || template.latestVersion
      if (requested > template.latestVersion)
        return coded(400, "template_input_invalid", "no such template version")
      if (template.retired)
        return coded(409, "template_retired", "template is retired")
      const source = findApp(template.sourceAppID)
      // Deleting a source Space deletes its template on the backend.
      if (!source) return coded(404, "template_not_found", "template not found")
      if (source.archived)
        return coded(409, "template_source_archived", "source is archived")
      const companyId = text(body.companyId)
      if (companyId) {
        const company = findCompany(companyId)
        if (!company || !isManager(company))
          return coded(
            403,
            "organization_manager_required",
            "organization manager required"
          )
      }
      const name = text(body.name) || template.name
      if (!name) return failure(422, "Space name is required")
      const app = newApp({ name, companyId })
      app.metadata.description = template.description
      workspace.apps.push(app)
      const c = template.content
      const created = (kind: string, n: number) => `${app.appID}-${kind}-${n}`
      const result = {
        replayed: false,
        space: {
          appID: app.appID,
          kgID: app.kgID,
          name: app.name,
          slug: app.slug,
          ownerCompanyID: companyId,
        },
        template: {
          id: template.id,
          name: template.name,
          version: requested,
        },
        created: {
          agents: c.agents.map((a, i) => ({
            key: a.key,
            id: created("agent", i),
            name: a.name,
          })),
          docs: c.docs.map((d, i) => ({
            key: d.key,
            id: created("doc", i),
            path: d.path,
          })),
          workflows: c.workflows.map((w, i) => ({
            key: w.key,
            id: created("workflow", i),
            name: w.name,
          })),
          schedules: c.schedules.map((s, i) => ({
            key: s.key,
            id: created("schedule", i),
            name: s.name,
            paused: true,
          })),
        },
        connectorRequirements: c.connectorRequirements,
      }
      spawns.set(key, { fingerprint, result })
      return result
    }
  ),
]
