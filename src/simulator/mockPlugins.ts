import { workspace } from "./routes/workspaceState"

// Plugin-store imports (DITTO-1580) in the simulator. The fixtures follow the
// backend's JSON contract (pkg/services/pluginimport): a sample marketplace
// whose entries cover each review state, one installed plugin whose next
// version moves an MCP server to a new host, and the Netlify bundle that
// backend bundles.go declares, with skill names read from its pinned commit.

type MockResult = {
  handled: true
  status: number
  body?: unknown
  delayMs?: number
}

const GITHUB = "https://github.com/"
const MARKETPLACE = `${GITHUB}northwind-labs/agent-plugins`
const MARKETPLACE_COMMIT = "9c41d07e5b2a8f63c1d4e7a0b9f2c5d8e1a4b7c0"
const RELEASE_NOTES_OLD = "3b7e2a915c0d4f68a2e1b9c7d5f3a0e8c6b4d2f1"
const TRIAGE_REPO = `${GITHUB}northwind-labs/issue-triage`
const TRIAGE_COMMIT = "51ae09c3d7f2b84e6a1c5d9f0b3e7a2c4d8f6b1e"
const STANDUP_REPO = `${GITHUB}northwind-labs/standup-notes`
const STANDUP_COMMIT = "e2d4f6a8c0b1d3e5f7a9c1b3d5e7f9a0b2c4d6e8"
const NETLIFY_REPO = `${GITHUB}netlify/context-and-tools`
const NETLIFY_COMMIT = "905256ef236890a842be1ff1c5fd6bb07baa1890"

const MIT = {
  spdx: "MIT",
  status: "allowed",
  source: "LICENSE",
}
const APACHE = {
  spdx: "Apache-2.0",
  status: "allowed",
  source: ".claude-plugin/plugin.json",
}
const REFUSED = {
  spdx: "LicenseRef-proprietary",
  status: "refused",
  source: "LICENSE",
  reason: "Proprietary terms: the licence does not allow copies.",
}

const MIT_TEXT = `MIT License

Copyright (c) 2026 Northwind Labs

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.`

const skill = (fields: {
  name: string
  description: string
  path: string
  markdown?: string
  status?: string
  reason?: string
  followup?: string
  scripts?: string[]
  files?: { path: string; text?: string; digest: string }[]
  license?: typeof MIT
  modelInvocable?: boolean
  digest: string
}) => ({
  license: fields.license ?? MIT,
  name: fields.name,
  description: fields.description,
  path: fields.path,
  markdown: fields.markdown,
  digest: fields.digest,
  status: fields.status ?? "importable",
  reason: fields.reason,
  followup: fields.followup,
  files: fields.files,
  scripts: fields.scripts,
  modelInvocable: fields.modelInvocable ?? true,
  userInvocable: true,
})

const releaseNotes = (latest: boolean) => ({
  author: { name: "Northwind Labs", url: "https://northwind.example" },
  license: MIT,
  source: {
    repository: MARKETPLACE,
    commit: latest ? MARKETPLACE_COMMIT : RELEASE_NOTES_OLD,
    path: "plugins/release-notes",
  },
  name: "release-notes",
  displayName: "Release notes",
  description: "Drafts release notes from merged pull requests.",
  version: latest ? "1.3.0" : "1.2.0",
  category: "productivity",
  formats: ["claude", "codex"],
  skills: [
    skill({
      name: "draft-release-notes",
      description:
        "Use when asked for release notes, a changelog entry or a summary of what shipped.",
      path: "skills/draft-release-notes",
      digest: latest ? "sha256:7d1f0a" : "sha256:2c9e4b",
      markdown: latest
        ? "# Draft release notes\n\nGroup merged pull requests by feature, fix and internal change.\nLead each entry with what a user notices, then link the pull request.\nSkip dependency bumps unless they fix a security issue.\n"
        : "# Draft release notes\n\nGroup merged pull requests by feature, fix and internal change.\nLead each entry with what a user notices.\n",
      files: [
        {
          path: "references/style.md",
          text: "Write in the past tense. Name the feature, not the ticket.\n",
          digest: "sha256:a01b2c",
        },
      ],
    }),
    skill({
      name: "changelog-style",
      description: "House style for CHANGELOG.md headings and entries.",
      path: "skills/changelog-style",
      digest: "sha256:5e6f70",
      markdown:
        "# Changelog style\n\nUse Keep a Changelog headings: Added, Changed, Fixed, Removed.\n",
      modelInvocable: false,
    }),
  ],
  mcpServers: [
    {
      name: "release-feed",
      transport: "http",
      url: latest
        ? "https://feed.northwind-cdn.example/mcp"
        : "https://feed.northwind.example/mcp",
    },
  ],
  components: [
    {
      kind: "mcp_remote",
      status: "separate",
      reason:
        "Remote MCP servers connect through Connectors, with their own sign-in.",
      followup: "DITTO-2766",
    },
  ],
  notices: [{ path: "LICENSE", text: MIT_TEXT }],
})

const dataCleanup = () => ({
  author: { name: "Northwind Labs" },
  license: APACHE,
  source: {
    repository: MARKETPLACE,
    commit: MARKETPLACE_COMMIT,
    path: "plugins/data-cleanup",
  },
  name: "data-cleanup",
  displayName: "Data cleanup",
  description: "Conventions and helpers for tidying CSV exports.",
  version: "0.4.1",
  category: "data",
  formats: ["claude"],
  skills: [
    skill({
      name: "csv-conventions",
      description:
        "Use when writing or reviewing CSV files: headers, dates and encodings.",
      path: "skills/csv-conventions",
      digest: "sha256:c5d6e7",
      license: APACHE,
      markdown:
        "# CSV conventions\n\nUse ISO 8601 dates, UTF-8 without a byte-order mark and snake_case headers.\n",
    }),
    skill({
      name: "dedupe-rows",
      description: "Removes duplicate rows from a CSV export.",
      path: "skills/dedupe-rows",
      digest: "sha256:d7e8f9",
      license: APACHE,
      status: "deferred",
      reason: "Ships scripts/dedupe.py, which Ditto can't run yet.",
      followup: "DITTO-2761",
      scripts: ["scripts/dedupe.py"],
    }),
    skill({
      name: "normalize-dates",
      description: "Rewrites mixed date formats to ISO 8601.",
      path: "skills/normalize-dates",
      digest: "sha256:e9f0a1",
      license: APACHE,
      status: "deferred",
      reason: "Ships scripts/normalize.mjs, which Ditto can't run yet.",
      followup: "DITTO-2761",
      scripts: ["scripts/normalize.mjs"],
    }),
  ],
  components: [
    {
      kind: "hooks",
      status: "deferred",
      reason: "Hooks run code on the plugin's own schedule.",
      followup: "DITTO-2763",
      paths: ["hooks/hooks.json"],
    },
  ],
  notices: [
    {
      path: "NOTICE",
      text: "Data cleanup\nCopyright 2026 Northwind Labs\n",
    },
  ],
})

const designReview = () => ({
  author: { name: "Studio Partners" },
  license: REFUSED,
  source: {
    repository: MARKETPLACE,
    commit: MARKETPLACE_COMMIT,
    path: "plugins/design-review",
  },
  name: "design-review",
  displayName: "Design review",
  description: "Checklists for reviewing product designs.",
  version: "2.0.0",
  category: "design",
  formats: ["claude", "cursor"],
  skills: [
    skill({
      name: "accessibility-pass",
      description: "Checks contrast, focus order and labels.",
      path: "skills/accessibility-pass",
      digest: "sha256:f1a2b3",
      license: REFUSED,
      status: "blocked",
      reason: "Ditto refuses licence LicenseRef-proprietary.",
    }),
    skill({
      name: "copy-review",
      description: "Reviews interface copy for tone.",
      path: "skills/copy-review",
      digest: "sha256:a3b4c5",
      license: REFUSED,
      status: "blocked",
      reason: "Ditto refuses licence LicenseRef-proprietary.",
    }),
  ],
})

const issueTriage = () => ({
  author: { name: "Northwind Labs" },
  license: MIT,
  source: { repository: TRIAGE_REPO, commit: TRIAGE_COMMIT },
  name: "issue-triage",
  displayName: "Issue triage",
  description: "Labels and routes new issues.",
  version: "0.9.0",
  category: "development",
  formats: ["claude", "codex"],
  skills: [
    skill({
      name: "triage-issue",
      description:
        "Use when a new issue needs a label, an owner and a priority.",
      path: "skills/triage-issue",
      digest: "sha256:b5c6d7",
      markdown:
        "# Triage an issue\n\nRead the issue, find a matching label, then suggest an owner from CODEOWNERS.\n",
    }),
  ],
  mcpServers: [
    {
      name: "tracker",
      transport: "http",
      url: "https://mcp.tracker.example/mcp",
    },
  ],
  components: [
    {
      kind: "mcp_remote",
      status: "separate",
      reason:
        "Remote MCP servers connect through Connectors, with their own sign-in.",
      followup: "DITTO-2766",
    },
  ],
  notices: [{ path: "LICENSE", text: MIT_TEXT }],
})

const standupNotes = () => ({
  author: { name: "Northwind Labs" },
  license: MIT,
  source: { repository: STANDUP_REPO, commit: STANDUP_COMMIT },
  name: "standup-notes",
  displayName: "Standup notes",
  description: "Turns yesterday's activity into a short standup update.",
  version: "1.0.0",
  category: "productivity",
  formats: ["agent-plugins"],
  skills: [
    skill({
      name: "write-standup",
      description: "Use when asked for a standup update or a daily summary.",
      path: "skills/write-standup",
      digest: "sha256:c7d8e9",
      markdown:
        "# Write a standup\n\nThree lines: done, next, blocked. Name people only when they asked.\n",
    }),
  ],
  notices: [{ path: "LICENSE", text: MIT_TEXT }],
})

// Names and descriptions as Netlify's plugin states them at the pinned commit
// (descriptions cut to their first clause).
const netlifySkill = (name: string, description: string, heading: string) =>
  skill({
    name,
    description,
    path: `agent-plugin/skills/${name}`,
    digest: `sha256:${name}`,
    markdown: `# ${heading}\n\nSee ${name}/SKILL.md at the pinned commit for the full text.\n`,
  })

const netlifySkills = () => ({
  author: { name: "Netlify" },
  license: { spdx: "MIT", status: "allowed", source: "LICENSE" },
  source: { repository: NETLIFY_REPO, commit: NETLIFY_COMMIT },
  name: "netlify-skills",
  version: "1.9.0",
  description: "Netlify platform skills for Claude Code",
  formats: ["claude", "cursor", "agent-plugins"],
  skills: [
    netlifySkill(
      "netlify-deploy",
      "Create, configure, and manage Netlify deploys from code.",
      "Netlify deploy"
    ),
    netlifySkill(
      "netlify-functions",
      "Write, configure, and deploy Netlify serverless functions in TypeScript, JavaScript, or Go.",
      "Netlify Functions"
    ),
    netlifySkill(
      "netlify-blobs",
      "Store and retrieve unstructured objects, files, and cache-like state on Netlify with the @netlify/blobs module.",
      "Netlify Blobs"
    ),
    netlifySkill(
      "netlify-forms",
      "Serverless form handling on Netlify-hosted sites.",
      "Netlify Forms"
    ),
  ],
  mcpServers: [
    { name: "netlify", transport: "http", url: "https://mcp.netlify.com/mcp" },
  ],
  notices: [
    { path: "LICENSE", text: "MIT License\n\nCopyright (c) 2025 Netlify\n" },
  ],
})

/** The fields the handlers read; each fixture carries more. */
type FixturePlugin = {
  author: { name?: string; url?: string }
  license: { spdx: string; status: string; source: string; reason?: string }
  source: { repository: string; commit: string; path?: string }
  name: string
  skills: ReturnType<typeof skill>[]
  [field: string]: unknown
}

const summary = (plugin: {
  license: object
  skills: { status: string }[]
}) => ({
  license: plugin.license,
  skills: plugin.skills.length,
  importable: plugin.skills.filter((s) => s.status === "importable").length,
  deferred: plugin.skills.filter((s) => s.status === "deferred").length,
  blocked: plugin.skills.filter((s) => s.status === "blocked").length,
})

/** The sample marketplace, as GET-free preview of its root returns it. */
export const simulatorMarketplace = () => ({
  owner: { name: "Northwind Labs", url: "https://northwind.example" },
  repository: MARKETPLACE,
  commit: MARKETPLACE_COMMIT,
  kind: "marketplace",
  name: "Northwind agent plugins",
  description: "Sample plugins for the Ditto simulator.",
  formats: ["claude", "codex"],
  entries: [
    {
      author: { name: "Northwind Labs" },
      source: { kind: "local", path: "plugins/release-notes" },
      name: "release-notes",
      description: releaseNotes(true).description,
      version: "1.3.0",
      category: "productivity",
      license: "MIT",
      summary: { ...summary(releaseNotes(true)), components: ["mcp_remote"] },
      formats: ["claude", "codex"],
    },
    {
      author: { name: "Northwind Labs" },
      source: { kind: "local", path: "plugins/data-cleanup" },
      name: "data-cleanup",
      description: dataCleanup().description,
      version: "0.4.1",
      category: "data",
      license: "Apache-2.0",
      summary: { ...summary(dataCleanup()), components: ["hooks"] },
      formats: ["claude"],
    },
    {
      author: { name: "Studio Partners" },
      source: { kind: "local", path: "plugins/design-review" },
      name: "design-review",
      description: designReview().description,
      version: "2.0.0",
      category: "design",
      summary: summary(designReview()),
      formats: ["claude", "cursor"],
    },
    {
      author: { name: "Northwind Labs" },
      source: {
        kind: "github",
        repository: TRIAGE_REPO,
        ref: "main",
      },
      name: "issue-triage",
      description: issueTriage().description,
      category: "development",
      license: "MIT",
      formats: ["claude", "codex"],
    },
    {
      author: { name: "Northwind Labs" },
      source: {
        kind: "unsupported",
        reason: "npm package sources aren't supported",
      },
      name: "local-runner",
      description: "Runs project scripts from a local package.",
      category: "development",
      formats: ["claude"],
    },
  ],
})

const MARKETPLACE_PLUGINS: Record<string, () => FixturePlugin> = {
  "release-notes": () => releaseNotes(true),
  "data-cleanup": dataCleanup,
  "design-review": designReview,
  "issue-triage": issueTriage,
}

/** The bundle backend bundles.go declares for the Netlify official app. */
export const simulatorNetlifyBundle = {
  app: "netlify",
  appMcpUrl: "https://netlify-mcp.netlify.app/mcp",
  repository: NETLIFY_REPO,
  commit: NETLIFY_COMMIT,
  plugin: "netlify-skills",
  reviewed: "DITTO-1580, 2026-11-12",
  mcpUrls: ["https://mcp.netlify.com/mcp"],
}

const pinFor = (
  repository: string,
  commit: string,
  plugin: { name: string; source: { commit: string } },
  ref?: string
) => ({
  repository,
  commit,
  ...(ref ? { ref } : {}),
  plugin: plugin.name,
  pluginCommit: plugin.source.commit,
})

type Pin = {
  repository: string
  commit: string
  ref?: string
  path?: string
  plugin: string
  pluginCommit: string
}

type Install = {
  id: string
  scope: "account" | "company"
  companyId?: string
  officialApp?: string
  enabled: boolean
  installedAt: string
  updatedAt: string
  pin: Pin
  plugin: FixturePlugin
}

const seedInstalls = (): Install[] => [
  {
    id: "sim-plugin-release-notes",
    scope: "account",
    enabled: true,
    installedAt: "2026-11-04T15:12:00Z",
    updatedAt: "2026-11-04T15:12:00Z",
    pin: {
      repository: MARKETPLACE,
      commit: RELEASE_NOTES_OLD,
      plugin: "release-notes",
      pluginCommit: RELEASE_NOTES_OLD,
    },
    plugin: releaseNotes(false),
  },
]

let installs = seedInstalls()
let nextInstall = 1

/** Resets the in-memory installs (tests). */
export function resetSimulatorPlugins() {
  installs = seedInstalls()
  nextInstall = 1
}

const refusal = (status: number, code: string, message: string) => ({
  handled: true as const,
  status,
  body: { status, code, message, ref: `sim-${code}` },
})

const isImportable = (s: { status: string }) => s.status === "importable"

/** The index entries an install lists. */
const indexOf = (plugin: FixturePlugin) =>
  plugin.skills.filter(isImportable).map((s) => ({
    name: s.name,
    description: s.description,
    modelInvocable: s.modelInvocable,
    userInvocable: s.userInvocable,
  }))

/** The plugin without skill and file texts, as settings read it. */
const outline = (plugin: FixturePlugin) => ({
  ...plugin,
  skills: plugin.skills.map((s) => ({
    ...s,
    markdown: undefined,
    files: s.files?.map((file) => ({ ...file, text: undefined })),
  })),
})

const view = (install: Install, withPlugin: boolean) => ({
  id: install.id,
  scope: install.scope,
  name: install.plugin.name,
  officialApp: install.officialApp,
  license: install.plugin.license.spdx,
  skills: indexOf(install.plugin),
  enabled: install.enabled,
  installedAt: install.installedAt,
  updatedAt: install.updatedAt,
  pin: install.pin,
  ...(withPlugin ? { plugin: outline(install.plugin) } : {}),
})

type Scope = { kind: "account" } | { kind: "company"; companyId: string }

/** Authorizes a scope the way pkg/api/v5/plugins.go does. */
function scopeOf(
  input: { scope?: unknown; companyId?: unknown },
  write: boolean
): Scope | MockResult {
  const scope = String(input.scope ?? "")
  const companyId = String(input.companyId ?? "")
  if (scope === "" || scope === "account") {
    if (companyId)
      return refusal(400, "", "companyId is only for scope company")
    return { kind: "account" }
  }
  if (scope !== "company")
    return refusal(400, "", "scope must be account or company")
  const company = workspace.companies.find((c) => c.id === companyId)
  if (!company) return refusal(404, "", "company not found")
  if (write && company.role !== "owner" && company.role !== "admin")
    return refusal(403, "", "forbidden")
  if (company.kind !== "company")
    return refusal(
      400,
      "",
      "Install plugins for a team organization, or for your own account."
    )
  return { kind: "company", companyId }
}

const inScope = (install: Install, scope: Scope) =>
  scope.kind === "account"
    ? install.scope === "account"
    : install.scope === "company" && install.companyId === scope.companyId

/** The newest version of an install, if the simulator has one. */
function latestFor(install: Install) {
  if (install.plugin.name !== "release-notes") return undefined
  const next = releaseNotes(true)
  if (install.pin.pluginCommit === next.source.commit) return undefined
  return {
    pin: pinFor(MARKETPLACE, MARKETPLACE_COMMIT, next),
    plugin: next,
  }
}

const RELEASE_NOTES_PATCH = `--- a/draft-release-notes/SKILL.md
+++ b/draft-release-notes/SKILL.md
@@ -2,4 +2,5 @@

 Group merged pull requests by feature, fix and internal change.
-Lead each entry with what a user notices.
+Lead each entry with what a user notices, then link the pull request.
+Skip dependency bumps unless they fix a security issue.
`

function updateFor(install: Install) {
  const latest = latestFor(install)
  if (!latest) return { status: "current" }
  const diff = {
    from: install.plugin.source,
    to: latest.plugin.source,
    digest: `sha256:sim-${install.pin.pluginCommit.slice(0, 7)}-${latest.pin.pluginCommit.slice(0, 7)}`,
    mcpServers: [
      {
        name: "release-feed",
        change: "changed",
        from: "https://feed.northwind.example/mcp",
        to: "https://feed.northwind-cdn.example/mcp",
        hostChanged: true,
      },
    ],
    skills: [
      {
        name: "draft-release-notes",
        change: "changed",
        fromStatus: "importable",
        toStatus: "importable",
        patch: RELEASE_NOTES_PATCH,
      },
    ],
    reinstall: [
      "MCP server release-feed moved from https://feed.northwind.example/mcp to https://feed.northwind-cdn.example/mcp",
    ],
  }
  return { latest: latest.pin, diff, status: "reinstall" }
}

function preview(body: Record<string, unknown>): MockResult {
  const officialApp = String(body.officialApp ?? "")
  if (officialApp) {
    if (officialApp !== simulatorNetlifyBundle.app)
      return refusal(400, "plugin_source_invalid", "no reviewed bundle")
    const plugin = netlifySkills()
    return {
      handled: true,
      status: 200,
      delayMs: 300,
      body: {
        catalog: {
          owner: { name: "Netlify" },
          repository: NETLIFY_REPO,
          commit: NETLIFY_COMMIT,
          kind: "plugin",
          name: plugin.name,
          description: plugin.description,
          formats: plugin.formats,
          entries: [
            {
              author: plugin.author,
              source: { kind: "local" },
              name: plugin.name,
              description: plugin.description,
              summary: summary(plugin),
              formats: plugin.formats,
            },
          ],
        },
        plugin,
        pin: pinFor(NETLIFY_REPO, NETLIFY_COMMIT, plugin, NETLIFY_COMMIT),
      },
    }
  }
  const source = String(body.source ?? "").trim()
  if (!source) return refusal(400, "plugin_source_invalid", "empty source")
  // Two sources show the other answers: an error, and a single plugin.
  if (/missing|not-found/i.test(source))
    return refusal(404, "plugin_source_not_found", "not found")
  if (/standup/i.test(source)) {
    const plugin = standupNotes()
    return {
      handled: true,
      status: 200,
      delayMs: 300,
      body: {
        catalog: {
          owner: plugin.author,
          repository: STANDUP_REPO,
          commit: STANDUP_COMMIT,
          kind: "plugin",
          name: plugin.name,
          description: plugin.description,
          formats: plugin.formats,
          entries: [
            {
              author: plugin.author,
              source: { kind: "local" },
              name: plugin.name,
              description: plugin.description,
              summary: summary(plugin),
              formats: plugin.formats,
            },
          ],
        },
        plugin,
        pin: pinFor(STANDUP_REPO, STANDUP_COMMIT, plugin),
      },
    }
  }
  const catalog = simulatorMarketplace()
  const chosen = String(body.plugin ?? "")
  if (!chosen)
    return { handled: true, status: 200, delayMs: 300, body: { catalog } }
  // Own keys only: "constructor" or "__proto__" is not a listed plugin.
  const load = Object.hasOwn(MARKETPLACE_PLUGINS, chosen)
    ? MARKETPLACE_PLUGINS[chosen]
    : undefined
  if (!load) return refusal(400, "plugin_unknown", "not listed")
  const plugin = load()
  return {
    handled: true,
    status: 200,
    delayMs: 300,
    body: {
      catalog,
      plugin,
      pin: pinFor(MARKETPLACE, MARKETPLACE_COMMIT, plugin),
    },
  }
}

/** The plugin a pin names, read again "upstream". */
function resolvePin(pin: Pin): FixturePlugin | undefined {
  const all: FixturePlugin[] = [
    ...Object.values(MARKETPLACE_PLUGINS).map((load) => load()),
    standupNotes(),
  ]
  return all.find(
    (plugin) =>
      plugin.name === pin.plugin && plugin.source.commit === pin.pluginCommit
  )
}

function install(body: Record<string, unknown>, scope: Scope): MockResult {
  const officialApp = String(body.officialApp ?? "")
  const pin = body.pin as Pin | undefined
  if (!pin === !officialApp)
    return refusal(400, "", "send either pin or officialApp")
  let plugin: FixturePlugin | undefined
  let stored: Pin
  if (officialApp) {
    if (officialApp !== simulatorNetlifyBundle.app)
      return refusal(400, "plugin_source_invalid", "no reviewed bundle")
    plugin = netlifySkills()
    stored = pinFor(NETLIFY_REPO, NETLIFY_COMMIT, plugin, NETLIFY_COMMIT)
  } else {
    plugin = resolvePin(pin!)
    if (!plugin)
      return refusal(409, "plugin_changed", "changed upstream since preview")
    stored = pin!
  }
  if (installs.filter((each) => inScope(each, scope)).length >= 32)
    return refusal(409, "plugin_limit", "limit")
  if (!plugin.skills.some(isImportable))
    return refusal(422, "plugin_not_importable", "nothing importable")
  if (
    installs.some(
      (each) => inScope(each, scope) && each.plugin.name === plugin!.name
    )
  )
    return refusal(409, "plugin_already_installed", "already installed")
  const now = new Date().toISOString()
  const created: Install = {
    id: `sim-plugin-${nextInstall++}`,
    scope: scope.kind,
    companyId: scope.kind === "company" ? scope.companyId : undefined,
    officialApp: officialApp || undefined,
    enabled: true,
    installedAt: now,
    updatedAt: now,
    pin: stored,
    plugin,
  }
  installs = [...installs, created]
  return { handled: true, status: 201, delayMs: 300, body: view(created, true) }
}

function applyUpdate(
  current: Install,
  body: Record<string, unknown>
): MockResult {
  const update = updateFor(current)
  if (!("latest" in update) || !update.latest)
    return refusal(409, "plugin_changed", "nothing to update")
  if (body.digest !== update.diff.digest)
    return refusal(409, "plugin_changed", "diff changed")
  if (update.diff.reinstall.length > 0 && body.acceptReinstall !== true)
    return refusal(409, "plugin_reinstall_required", "reinstall")
  const latest = latestFor(current)
  if (!latest) return refusal(409, "plugin_changed", "nothing to update")
  const next: Install = {
    ...current,
    pin: latest.pin,
    plugin: latest.plugin,
    updatedAt: new Date().toISOString(),
  }
  installs = installs.map((each) => (each.id === current.id ? next : each))
  return { handled: true, status: 200, delayMs: 300, body: view(next, true) }
}

export function handleMockPlugins(
  path: string,
  options: { method?: string; body?: unknown } = {}
): MockResult | null {
  const url = new URL(path, "https://simulator.local")
  const match = url.pathname.match(
    /^\/api\/v5\/plugins(?:\/([^/]+))?(?:\/(check-update|update))?$/
  )
  if (!match) return null
  const method = options.method ?? "GET"
  const body = (options.body ?? {}) as Record<string, unknown>
  const [, rawId, action] = match
  if (rawId === "preview" && !action) {
    return method === "POST"
      ? preview(body)
      : refusal(405, "", "Method not allowed")
  }
  const query = {
    scope: url.searchParams.get("scope") ?? "",
    companyId: url.searchParams.get("companyId") ?? "",
  }
  if (!rawId) {
    if (method === "GET") {
      const scope = scopeOf(query, false)
      if ("handled" in scope) return scope
      return {
        handled: true,
        status: 200,
        body: {
          installs: installs
            .filter((each) => inScope(each, scope))
            .map((each) => view(each, false)),
          bundles: [simulatorNetlifyBundle],
        },
      }
    }
    if (method === "POST") {
      const scope = scopeOf(body, true)
      if ("handled" in scope) return scope
      return install(body, scope)
    }
    return refusal(405, "", "Method not allowed")
  }
  const id = decodeURIComponent(rawId)
  const write = method !== "GET"
  const scope = scopeOf(
    method === "GET" || method === "DELETE" ? query : body,
    write
  )
  if ("handled" in scope) return scope
  const current = installs.find(
    (each) => each.id === id && inScope(each, scope)
  )
  if (!current) return refusal(404, "", "plugin install not found")
  if (action === "check-update")
    return method === "POST"
      ? { handled: true, status: 200, delayMs: 300, body: updateFor(current) }
      : refusal(405, "", "Method not allowed")
  if (action === "update")
    return method === "POST"
      ? applyUpdate(current, body)
      : refusal(405, "", "Method not allowed")
  switch (method) {
    case "GET":
      return { handled: true, status: 200, body: view(current, true) }
    case "PATCH":
      if (typeof body.enabled !== "boolean")
        return refusal(400, "", "enabled is required")
      installs = installs.map((each) =>
        each.id === id ? { ...each, enabled: body.enabled as boolean } : each
      )
      return { handled: true, status: 204 }
    case "DELETE":
      installs = installs.filter((each) => each.id !== id)
      return { handled: true, status: 204 }
    default:
      return refusal(405, "", "Method not allowed")
  }
}
