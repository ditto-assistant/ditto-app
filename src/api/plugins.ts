import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// Skills imported from public plugin stores (DITTO-1580). Mirrors backend
// pkg/api/v5/plugins.go and pkg/services/pluginimport: preview a marketplace
// or plugin repository, install its Markdown skills pinned to the reviewed
// commit, and review every update as a diff before it applies.

// Go encodes a nil slice as null; every list reads as an array. Optional
// fields are omitempty: absent, never null.
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((items) => items ?? [])

export const PluginPersonSchema = z.object({
  name: z.string().optional(),
  email: z.string().optional(),
  url: z.string().optional(),
})
export type PluginPerson = z.infer<typeof PluginPersonSchema>

export const PluginLicenseSchema = z.object({
  spdx: z.string(),
  /** allowed | review (copyleft, needs a person) | refused | missing. */
  status: z.string(),
  /** Where the licence was read: a manifest field or a file path. */
  source: z.string(),
  reason: z.string().optional(),
})
export type PluginLicense = z.infer<typeof PluginLicenseSchema>

/**
 * Exactly what a person reviewed. An install or update sends it back as the
 * preview returned it, so unknown fields are kept.
 */
export const PluginPinSchema = z.looseObject({
  repository: z.string(),
  commit: z.string(),
  ref: z.string().optional(),
  path: z.string().optional(),
  plugin: z.string(),
  pluginCommit: z.string(),
})
export type PluginPin = z.infer<typeof PluginPinSchema>

export const PluginEntrySourceSchema = z.object({
  /** local (inside the catalog), github (another repository) or unsupported. */
  kind: z.string(),
  repository: z.string().optional(),
  path: z.string().optional(),
  ref: z.string().optional(),
  commit: z.string().optional(),
  reason: z.string().optional(),
})

export const PluginSummarySchema = z.object({
  license: PluginLicenseSchema,
  skills: z.number(),
  importable: z.number(),
  deferred: z.number(),
  blocked: z.number(),
  components: list(z.string()),
})

export const PluginEntrySchema = z.object({
  author: PluginPersonSchema.default({}),
  source: PluginEntrySourceSchema,
  name: z.string(),
  description: z.string().optional(),
  version: z.string().optional(),
  category: z.string().optional(),
  homepage: z.string().optional(),
  /** What the marketplace declares; the plugin's own files decide. */
  license: z.string().optional(),
  /** Only for entries inside the catalog's repository. */
  summary: PluginSummarySchema.optional(),
  formats: list(z.string()),
})
export type PluginEntry = z.infer<typeof PluginEntrySchema>

export const PluginCatalogSchema = z.object({
  owner: PluginPersonSchema.default({}),
  repository: z.string(),
  commit: z.string(),
  path: z.string().optional(),
  kind: z.string(),
  name: z.string(),
  description: z.string().optional(),
  formats: list(z.string()),
  entries: list(PluginEntrySchema),
  problems: list(z.string()),
})
export type PluginCatalog = z.infer<typeof PluginCatalogSchema>

export const PluginSkillSchema = z.object({
  license: PluginLicenseSchema,
  name: z.string(),
  description: z.string(),
  path: z.string(),
  /** SKILL.md without frontmatter: previews of importable skills only. */
  markdown: z.string().optional(),
  digest: z.string(),
  /** importable | deferred | blocked. */
  status: z.string(),
  reason: z.string().optional(),
  followup: z.string().optional(),
  files: list(
    z.object({
      path: z.string(),
      text: z.string().optional(),
      digest: z.string(),
    })
  ),
  scripts: list(z.string()),
  notCarried: list(z.string()),
  modelInvocable: z.boolean(),
  userInvocable: z.boolean(),
})
export type PluginSkill = z.infer<typeof PluginSkillSchema>

export const PluginMcpServerSchema = z.object({
  name: z.string(),
  /** http, sse or stdio. */
  transport: z.string(),
  url: z.string().optional(),
  command: z.string().optional(),
})
export type PluginMcpServer = z.infer<typeof PluginMcpServerSchema>

export const PluginComponentSchema = z.object({
  /** commands, agents, hooks, mcp_stdio, mcp_remote, lsp, apps, rules, ... */
  kind: z.string(),
  /** deferred | separate | blocked. */
  status: z.string(),
  reason: z.string(),
  followup: z.string().optional(),
  paths: list(z.string()),
})
export type PluginComponent = z.infer<typeof PluginComponentSchema>

export const PluginSourceSchema = z.object({
  repository: z.string(),
  commit: z.string(),
  path: z.string().optional(),
})
export type PluginSource = z.infer<typeof PluginSourceSchema>

export const PluginSchema = z.object({
  author: PluginPersonSchema.default({}),
  license: PluginLicenseSchema,
  source: PluginSourceSchema,
  name: z.string(),
  displayName: z.string().optional(),
  description: z.string().optional(),
  version: z.string().optional(),
  homepage: z.string().optional(),
  category: z.string().optional(),
  formats: list(z.string()),
  skills: list(PluginSkillSchema),
  mcpServers: list(PluginMcpServerSchema),
  components: list(PluginComponentSchema),
  notices: list(z.object({ path: z.string(), text: z.string() })),
  problems: list(z.string()),
})
export type Plugin = z.infer<typeof PluginSchema>

/** A location read for review; `plugin` and `pin` once one is chosen. */
export const PluginPreviewSchema = z.object({
  catalog: PluginCatalogSchema,
  plugin: PluginSchema.optional(),
  pin: PluginPinSchema.optional(),
})
export type PluginPreview = z.infer<typeof PluginPreviewSchema>

export const InstalledPluginSchema = z.object({
  id: z.string(),
  scope: z.string(),
  name: z.string(),
  officialApp: z.string().optional(),
  /** The plugin's SPDX licence. */
  license: z.string(),
  skills: list(
    z.object({
      name: z.string(),
      description: z.string(),
      modelInvocable: z.boolean(),
      userInvocable: z.boolean(),
    })
  ),
  enabled: z.boolean(),
  installedAt: z.string(),
  updatedAt: z.string(),
  pin: PluginPinSchema,
  /** Outline (no skill text); only on a single install's read. */
  plugin: PluginSchema.optional(),
})
export type InstalledPlugin = z.infer<typeof InstalledPluginSchema>

/** An official catalog app's reviewed skills (the bundling contract). */
export const PluginBundleSchema = z.object({
  /** The app's slug in OFFICIAL_MCP_APPS. */
  app: z.string(),
  appMcpUrl: z.string(),
  repository: z.string(),
  commit: z.string(),
  path: z.string().optional(),
  plugin: z.string(),
  reviewed: z.string(),
  mcpUrls: list(z.string()),
})
export type PluginBundle = z.infer<typeof PluginBundleSchema>

export const PluginListSchema = z.object({
  installs: list(InstalledPluginSchema),
  bundles: list(PluginBundleSchema),
})
export type PluginList = z.infer<typeof PluginListSchema>

const ChangeSchema = z.object({ from: z.string(), to: z.string() })

export const PluginDiffSchema = z.object({
  license: ChangeSchema.optional(),
  author: ChangeSchema.optional(),
  from: PluginSourceSchema,
  to: PluginSourceSchema,
  /** Echoed back with the update: it applies only this exact diff. */
  digest: z.string(),
  /** Why the new version cannot be installed at all. */
  blocked: z.string().optional(),
  mcpServers: list(
    z.object({
      name: z.string(),
      /** added | removed | changed. */
      change: z.string(),
      from: z.string().optional(),
      to: z.string().optional(),
      hostChanged: z.boolean().default(false),
    })
  ),
  code: list(z.object({ path: z.string(), change: z.string() })),
  skills: list(
    z.object({
      name: z.string(),
      change: z.string(),
      fromStatus: z.string().optional(),
      toStatus: z.string().optional(),
      /** Unified diff of SKILL.md and its files. */
      patch: z.string().optional(),
    })
  ),
  /** Why this update must be accepted as a new install. */
  reinstall: list(z.string()),
})
export type PluginDiff = z.infer<typeof PluginDiffSchema>

export const PluginUpdateSchema = z.object({
  latest: PluginPinSchema.optional(),
  diff: PluginDiffSchema.optional(),
  /** current | available | reinstall | blocked. */
  status: z.string(),
})
export type PluginUpdate = z.infer<typeof PluginUpdateSchema>

/** Whose installs a request acts on. */
export type PluginScope =
  | { scope: "account" }
  | { scope: "company"; companyId: string }

export const ACCOUNT_PLUGIN_SCOPE: PluginScope = { scope: "account" }

/** A stable key for caches and DOM ids. */
export function pluginScopeKey(scope: PluginScope): string {
  return scope.scope === "company" ? `company:${scope.companyId}` : "account"
}

function scopeQuery(scope: PluginScope): string {
  const params = new URLSearchParams({ scope: scope.scope })
  if (scope.scope === "company") params.set("companyId", scope.companyId)
  return params.toString()
}

export function pluginsUrl(scope: PluginScope): string {
  return `/api/v5/plugins?${scopeQuery(scope)}`
}

export function pluginUrl(id: string, scope: PluginScope): string {
  return `/api/v5/plugins/${encodeURIComponent(id)}?${scopeQuery(scope)}`
}

/** What to preview: a pasted location (and a chosen entry), or an app's bundle. */
export type PluginPreviewRequest =
  | { source: string; plugin?: string }
  | { officialApp: string }

export function previewPlugin(request: PluginPreviewRequest, user: User) {
  return fetchDittoAPIOrThrow("/api/v5/plugins/preview", PluginPreviewSchema, {
    user,
    method: "POST",
    body: request,
  })
}

/** Installs exactly a previewed pin, or an official app's reviewed bundle. */
export function installPlugin(
  scope: PluginScope,
  install: { pin: PluginPin } | { officialApp: string },
  user: User
) {
  return fetchDittoAPIOrThrow("/api/v5/plugins", InstalledPluginSchema, {
    user,
    method: "POST",
    body: { ...scope, ...install },
  })
}

export function setPluginEnabled(
  id: string,
  scope: PluginScope,
  enabled: boolean,
  user: User
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/plugins/${encodeURIComponent(id)}`,
    z.void(),
    { user, method: "PATCH", body: { ...scope, enabled } }
  )
}

export function removePlugin(id: string, scope: PluginScope, user: User) {
  return fetchDittoAPIOrThrow(pluginUrl(id, scope), z.void(), {
    user,
    method: "DELETE",
  })
}

export function checkPluginUpdate(id: string, scope: PluginScope, user: User) {
  return fetchDittoAPIOrThrow(
    `/api/v5/plugins/${encodeURIComponent(id)}/check-update`,
    PluginUpdateSchema,
    // The handler decodes a JSON body; the scope is always sent.
    { user, method: "POST", body: { ...scope } }
  )
}

export type PluginUpdateRequest = {
  to: PluginPin
  digest: string
  acceptReinstall?: boolean
}

export function applyPluginUpdate(
  id: string,
  scope: PluginScope,
  update: PluginUpdateRequest,
  user: User
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/plugins/${encodeURIComponent(id)}/update`,
    InstalledPluginSchema,
    { user, method: "POST", body: { ...scope, ...update } }
  )
}
