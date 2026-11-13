import { describe, expect, it } from "vitest"
import type { Company } from "@/api/companies"
import {
  type InstalledPlugin,
  PluginEntrySchema,
  type PluginPin,
  PluginUpdateSchema,
} from "@/api/plugins"
import {
  bundleForApp,
  canManageOrganizationPlugins,
  entryCategories,
  entryState,
  filterEntries,
  firstOf,
  hostChanges,
  installForApp,
  installSources,
  planUpdate,
  repositoryName,
  safeHttpUrl,
  sourceLabel,
  sourceUrl,
  updateRequest,
} from "./pluginSkills"

const entry = (fields: Record<string, unknown>) =>
  PluginEntrySchema.parse({
    author: {},
    source: { kind: "local" },
    formats: [],
    ...fields,
  })

const summary = (fields: Record<string, unknown>) => ({
  license: { spdx: "MIT", status: "allowed", source: "LICENSE" },
  skills: 0,
  importable: 0,
  deferred: 0,
  blocked: 0,
  ...fields,
})

const entries = [
  entry({
    name: "python-development",
    description: "Modern Python tooling",
    category: "languages",
    author: { name: "Seth Hobson" },
    license: "MIT",
    summary: summary({ skills: 5, importable: 5 }),
  }),
  entry({
    name: "data-cleanup",
    category: "data",
    summary: summary({ skills: 3, importable: 1, deferred: 2 }),
  }),
  entry({
    name: "office-docs",
    category: "productivity",
    summary: summary({
      skills: 4,
      deferred: 4,
      license: { spdx: "Apache-2.0", status: "allowed", source: "LICENSE" },
    }),
  }),
  entry({
    name: "design-review",
    category: "design",
    summary: summary({
      skills: 2,
      blocked: 2,
      license: {
        spdx: "LicenseRef-proprietary",
        status: "refused",
        source: "LICENSE",
      },
    }),
  }),
  entry({
    name: "netlify-skills",
    category: "development",
    source: {
      kind: "github",
      repository: "https://github.com/netlify/context-and-tools",
    },
  }),
  entry({
    name: "npm-runner",
    category: "development",
    source: { kind: "unsupported", reason: "npm sources aren't supported" },
  }),
]

describe("catalog entries", () => {
  it("says what choosing each entry would bring", () => {
    expect(entries.map(entryState)).toEqual([
      { kind: "importable", importable: 5, skills: 5 },
      { kind: "importable", importable: 1, skills: 3 },
      { kind: "nothing", why: "deferred" },
      { kind: "nothing", why: "licence" },
      { kind: "inspect", repository: "netlify/context-and-tools" },
      { kind: "unsupported", reason: "npm sources aren't supported" },
    ])
  })

  it("keeps entries not read yet when only importable ones are shown", () => {
    expect(
      filterEntries(entries, {
        query: "",
        importableOnly: true,
        category: "",
      }).map((e) => e.name)
    ).toEqual(["python-development", "data-cleanup", "netlify-skills"])
  })

  it("matches every word against name, description, author, licence and repository", () => {
    const names = (query: string) =>
      filterEntries(entries, {
        query,
        importableOnly: false,
        category: "",
      }).map((e) => e.name)
    expect(names("python HOBSON")).toEqual(["python-development"])
    expect(names("context-and-tools")).toEqual(["netlify-skills"])
    expect(names("mit tooling")).toEqual(["python-development"])
    expect(names("python netlify")).toEqual([])
    expect(names("  ")).toHaveLength(entries.length)
  })

  it("filters by category and lists categories by size", () => {
    expect(
      filterEntries(entries, {
        query: "",
        importableOnly: false,
        category: "development",
      }).map((e) => e.name)
    ).toEqual(["netlify-skills", "npm-runner"])
    expect(entryCategories(entries)).toEqual([
      { name: "development", count: 2 },
      { name: "data", count: 1 },
      { name: "design", count: 1 },
      { name: "languages", count: 1 },
      { name: "productivity", count: 1 },
    ])
  })

  it("filters a 300-entry marketplace without losing its order", () => {
    const many = Array.from({ length: 316 }, (_, i) =>
      entry({
        name: `plugin-${i}`,
        summary: summary({ skills: 1, importable: i % 3 === 0 ? 1 : 0 }),
      })
    )
    const shown = filterEntries(many, {
      query: "plugin-1",
      importableOnly: true,
      category: "",
    })
    expect(shown.map((e) => e.name).slice(0, 3)).toEqual([
      "plugin-12",
      "plugin-15",
      "plugin-18",
    ])
    expect(shown.every((e) => entryState(e).kind === "importable")).toBe(true)
  })
})

const pin: PluginPin = {
  repository: "https://github.com/acme/plugins",
  commit: "a".repeat(40),
  plugin: "acme",
  pluginCommit: "b".repeat(40),
}
const source = {
  repository: "https://github.com/acme/plugins",
  commit: "a".repeat(40),
}
const diff = (fields: Record<string, unknown> = {}) => ({
  from: source,
  to: { ...source, commit: "c".repeat(40) },
  digest: "sha256:digest",
  ...fields,
})
const plan = (update: Record<string, unknown>) =>
  planUpdate(PluginUpdateSchema.parse(update))

describe("update decisions", () => {
  it("does nothing for an install that is current", () => {
    const current = plan({ status: "current" })
    expect(current).toEqual({ kind: "current" })
    expect(updateRequest(current, { reinstallConfirmed: true })).toBe(undefined)
  })

  it("applies an available update with exactly the reviewed digest", () => {
    const available = plan({ status: "available", latest: pin, diff: diff() })
    expect(available.kind).toBe("available")
    expect(updateRequest(available, { reinstallConfirmed: false })).toEqual({
      to: pin,
      digest: "sha256:digest",
    })
  })

  it("sends acceptReinstall only after the person confirms a reinstall", () => {
    const moved = plan({
      status: "reinstall",
      latest: pin,
      diff: diff({
        mcpServers: [
          {
            name: "api",
            change: "changed",
            from: "https://a.example/mcp",
            to: "https://b.example/mcp",
            hostChanged: true,
          },
        ],
        reinstall: ["MCP server api moved from a to b"],
      }),
    })
    expect(moved).toMatchObject({
      kind: "reinstall",
      reasons: ["MCP server api moved from a to b"],
    })
    expect(updateRequest(moved, { reinstallConfirmed: false })).toBe(undefined)
    expect(updateRequest(moved, { reinstallConfirmed: true })).toEqual({
      to: pin,
      digest: "sha256:digest",
      acceptReinstall: true,
    })
    if (moved.kind !== "reinstall") throw new Error("expected a reinstall")
    expect(hostChanges(moved.diff).map((server) => server.name)).toEqual([
      "api",
    ])
  })

  it("treats an available update with reinstall reasons as a reinstall", () => {
    const listed = plan({
      status: "available",
      latest: pin,
      diff: diff({ reinstall: ["new code: scripts/run.sh"] }),
    })
    expect(listed.kind).toBe("reinstall")
    expect(updateRequest(listed, { reinstallConfirmed: false })).toBe(undefined)
  })

  it("never applies a blocked or malformed update", () => {
    const blocked = plan({
      status: "blocked",
      latest: pin,
      diff: diff({ blocked: "the new version has no importable skills" }),
    })
    expect(blocked).toMatchObject({
      kind: "blocked",
      reason: "the new version has no importable skills",
    })
    // A diff that says blocked wins over the status.
    expect(
      plan({
        status: "available",
        latest: pin,
        diff: diff({ blocked: "relicensed" }),
      }).kind
    ).toBe("blocked")
    // Missing pin or diff, or a status this app does not know.
    expect(plan({ status: "available", diff: diff() }).kind).toBe("blocked")
    expect(plan({ status: "reinstall", latest: pin }).kind).toBe("blocked")
    expect(plan({ status: "later", latest: pin, diff: diff() }).kind).toBe(
      "blocked"
    )
    for (const each of [blocked, plan({ status: "later" })])
      expect(updateRequest(each, { reinstallConfirmed: true })).toBe(undefined)
  })
})

describe("sources and links", () => {
  it("names a repository and links the tree at the reviewed commit", () => {
    expect(repositoryName("https://github.com/acme/plugins/")).toBe(
      "acme/plugins"
    )
    expect(sourceLabel({ ...source, path: "plugins/x" })).toBe(
      "acme/plugins/plugins/x@aaaaaaa"
    )
    expect(sourceUrl({ ...source, path: "plugins/a b" })).toBe(
      `https://github.com/acme/plugins/tree/${"a".repeat(40)}/plugins/a%20b`
    )
    expect(sourceUrl(source)).toBe(
      `https://github.com/acme/plugins/tree/${"a".repeat(40)}`
    )
    expect(
      sourceUrl({ repository: "https://gitlab.com/x/y", commit: "1" })
    ).toBe(undefined)
    // A link the browser would resolve outside the reviewed tree is not drawn.
    for (const path of ["../../../evil/repo", "plugins/../..", "./x", "a/."])
      expect(sourceUrl({ ...source, path })).toBe(undefined)
  })

  it("only links http(s) URLs from a manifest", () => {
    expect(safeHttpUrl("https://acme.example/docs")).toBe(
      "https://acme.example/docs"
    )
    expect(safeHttpUrl("javascript:alert(1)")).toBe(undefined)
    expect(safeHttpUrl("data:text/html,hi")).toBe(undefined)
    expect(safeHttpUrl("not a url")).toBe(undefined)
    expect(safeHttpUrl(undefined)).toBe(undefined)
  })

  it("shows where an install's skills came from, and its catalog when that differs", () => {
    const install = {
      pin: {
        ...pin,
        repository: "https://github.com/anthropics/claude-plugins-official",
      },
    } as InstalledPlugin
    expect(installSources(install)).toEqual({
      source: {
        repository: "https://github.com/anthropics/claude-plugins-official",
        commit: pin.commit,
        path: undefined,
      },
    })
    const withOutline = {
      ...install,
      plugin: {
        source: {
          repository: "https://github.com/netlify/context-and-tools",
          commit: pin.pluginCommit,
        },
      },
    } as InstalledPlugin
    expect(installSources(withOutline)).toMatchObject({
      source: { repository: "https://github.com/netlify/context-and-tools" },
      catalog: {
        repository: "https://github.com/anthropics/claude-plugins-official",
      },
    })
    // A trailing slash does not make one repository two.
    const sameRepository = {
      ...install,
      pin: { ...install.pin, repository: `${install.pin.repository}/` },
      plugin: { source: { repository: install.pin.repository, commit: "b" } },
    } as InstalledPlugin
    expect(installSources(sameRepository)).toEqual({
      source: { repository: install.pin.repository, commit: "b" },
    })
  })
})

describe("scopes and bundles", () => {
  const company = (kind: string, role: string) =>
    ({ id: "c", name: "Acme", kind, role }) as Company

  it("lets owners and admins of team organizations install", () => {
    expect(canManageOrganizationPlugins(company("company", "owner"))).toBe(true)
    expect(canManageOrganizationPlugins(company("company", "admin"))).toBe(true)
    expect(canManageOrganizationPlugins(company("company", "member"))).toBe(
      false
    )
    expect(canManageOrganizationPlugins(company("personal", "owner"))).toBe(
      false
    )
  })

  it("finds an official app's bundle and the install it made", () => {
    const bundles = [
      {
        app: "netlify",
        appMcpUrl: "",
        repository: "",
        commit: "",
        plugin: "netlify-skills",
        reviewed: "",
        mcpUrls: [],
      },
    ]
    expect(bundleForApp("netlify", bundles)?.plugin).toBe("netlify-skills")
    expect(bundleForApp("granola", bundles)).toBe(undefined)
    const installs = [
      { id: "1", officialApp: undefined },
      { id: "2", officialApp: "netlify" },
    ] as InstalledPlugin[]
    expect(installForApp("netlify", installs)?.id).toBe("2")
    expect(installForApp("granola", installs)).toBe(undefined)
  })

  it("shows a few skill names and counts the rest", () => {
    expect(firstOf(["a", "b", "c"], 2)).toEqual({ shown: ["a", "b"], more: 1 })
    expect(firstOf(["a"], 2)).toEqual({ shown: ["a"], more: 0 })
  })
})
