import {
  type PublishTemplateResponse,
  PublishTemplateResponseSchema,
  type SpawnResult,
  SpawnResultSchema,
  type TemplatePreview,
  TemplatePreviewSchema,
  type TemplateSummary,
  TemplateSummarySchema,
} from "@/api/spaceTemplates"

/** Wire-shaped (pre-parse) template summary, as the backend sends it. */
export function rawTemplateSummary(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    id: "tpl-research",
    name: "Research desk",
    description: "Two research agents and a weekly digest.",
    visibility: "private",
    companyId: "",
    companyName: "",
    latestVersion: 2,
    canManage: true,
    sourceSpace: { appID: "app-research", name: "Research" },
    sourceArchived: false,
    retired: false,
    spawnable: true,
    counts: {
      agents: 2,
      docs: 1,
      workflows: 1,
      schedules: 1,
      connectorRequirements: 1,
    },
    updatedAt: "2026-11-01T09:00:00Z",
    ...overrides,
  }
}

export function templateSummary(
  overrides: Record<string, unknown> = {}
): TemplateSummary {
  return TemplateSummarySchema.parse(rawTemplateSummary(overrides))
}

export function rawTemplatePreview(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    template: rawTemplateSummary(),
    version: 2,
    publishedAt: "2026-11-01T09:00:00Z",
    manifestSha256: "a".repeat(64),
    space: { name: "Research", description: "Where research briefs live." },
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
        instructions: [{ title: "Cite every source" }],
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
        excerpt: "Start every brief with the question.",
      },
    ],
    workflows: [
      {
        key: "wf-1",
        name: "Weekly research digest",
        description: "Collects new sources.",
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
        usedBy: [{ kind: "agent", name: "Research lead" }],
      },
    ],
    excluded: [
      {
        kind: "memories",
        count: 214,
        reason: "Memories stay in the original Space.",
      },
      { kind: "members", count: 3, reason: "Access starts fresh." },
    ],
    ...overrides,
  }
}

export function templatePreview(
  overrides: Record<string, unknown> = {}
): TemplatePreview {
  return TemplatePreviewSchema.parse(rawTemplatePreview(overrides))
}

export function publishResponse(
  overrides: Record<string, unknown> = {}
): PublishTemplateResponse {
  return PublishTemplateResponseSchema.parse({
    dryRun: false,
    template: rawTemplateSummary(),
    version: 3,
    unchanged: false,
    preview: rawTemplatePreview(),
    ...overrides,
  })
}

export function spawnResult(
  overrides: Record<string, unknown> = {}
): SpawnResult {
  return SpawnResultSchema.parse({
    replayed: false,
    space: {
      appID: "app-new",
      kgID: "app_app-new_uid",
      name: "Research (copy)",
      slug: "research-copy",
      ownerCompanyID: "",
    },
    template: { id: "tpl-research", name: "Research desk", version: 2 },
    created: {
      agents: [{ key: "agent-1", id: "agent-new", name: "Research lead" }],
      docs: [{ key: "doc-1", id: "doc-new", path: "briefs/README.md" }],
      workflows: [{ key: "wf-1", id: "wf-new", name: "Weekly digest" }],
      schedules: [
        { key: "sched-1", id: "sched-new", name: "Monday", paused: true },
      ],
    },
    connectorRequirements: [
      {
        kind: "composio",
        app: "notion",
        label: "Notion",
        tools: [],
        usedBy: [],
      },
    ],
    ...overrides,
  })
}
