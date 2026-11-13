import { afterEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => fetchMock(...args),
}))

import {
  applyPluginUpdate,
  checkPluginUpdate,
  InstalledPluginSchema,
  installPlugin,
  PluginListSchema,
  PluginPinSchema,
  PluginPreviewSchema,
  pluginScopeKey,
  pluginsUrl,
  pluginUrl,
  PluginUpdateSchema,
  previewPlugin,
  removePlugin,
  setPluginEnabled,
} from "./plugins"

// JSON as backend pkg/services/pluginimport encodes it: omitempty fields are
// absent, and a nil slice without omitempty is null.
const marketplacePreview = {
  catalog: {
    owner: { name: "Seth Hobson" },
    repository: "https://github.com/wshobson/agents",
    commit: "9c6b2f0d4a1e3c5b7d9f1a3c5e7b9d1f3a5c7e9b",
    kind: "marketplace",
    name: "claude-code-workflows",
    formats: ["claude", "codex", "cursor"],
    entries: [
      {
        author: { name: "Seth Hobson", url: "https://github.com/wshobson" },
        source: { kind: "local", path: "plugins/python-development" },
        name: "python-development",
        description: "Modern Python development",
        version: "1.2.1",
        category: "languages",
        license: "MIT",
        summary: {
          license: { spdx: "MIT", status: "allowed", source: "LICENSE" },
          skills: 5,
          importable: 5,
          deferred: 0,
          blocked: 0,
        },
        formats: ["claude"],
      },
      {
        author: {},
        source: {
          kind: "github",
          repository: "https://github.com/netlify/context-and-tools",
          ref: "main",
        },
        name: "netlify-skills",
        formats: null,
      },
      {
        author: {},
        source: { kind: "unsupported", reason: "npm sources aren't supported" },
        name: "npm-thing",
        formats: [],
      },
    ],
  },
}

const pluginPreview = {
  catalog: { ...marketplacePreview.catalog, entries: null, problems: null },
  plugin: {
    author: { name: "Descript" },
    license: {
      spdx: "Apache-2.0",
      status: "allowed",
      source: ".codex-plugin/plugin.json",
    },
    source: {
      repository: "https://github.com/descriptinc/descript-mcp",
      commit: "8f942b6a0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f",
    },
    name: "descript",
    formats: ["codex", "cursor", "agent-plugins"],
    skills: [
      {
        license: {
          spdx: "Apache-2.0",
          status: "allowed",
          source: "LICENSE",
        },
        name: "edit-video",
        description: "Edit a Descript project",
        path: "skills/edit-video",
        markdown: "# Edit video\n",
        digest: "sha256:aa",
        status: "importable",
        files: [
          { path: "references/api.md", text: "API", digest: "sha256:bb" },
        ],
        modelInvocable: true,
        userInvocable: true,
      },
      {
        license: {
          spdx: "Apache-2.0",
          status: "allowed",
          source: "LICENSE",
        },
        name: "render",
        description: "Render an export",
        path: "skills/render",
        digest: "sha256:cc",
        status: "deferred",
        reason: "ships scripts",
        followup: "DITTO-2761",
        scripts: ["scripts/render.sh"],
        modelInvocable: false,
        userInvocable: true,
      },
    ],
    mcpServers: [
      {
        name: "descript",
        transport: "http",
        url: "https://api.descript.com/v2/mcp",
      },
    ],
    components: [
      {
        kind: "hooks",
        status: "deferred",
        reason: "hooks run code",
        followup: "DITTO-2763",
      },
    ],
    notices: [{ path: "NOTICE", text: "Descript\n" }],
  },
  pin: {
    repository: "https://github.com/descriptinc/descript-mcp",
    commit: "8f942b6a0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f",
    plugin: "descript",
    pluginCommit: "8f942b6a0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f",
  },
}

const installed = {
  installedAt: "2026-11-12T10:00:00Z",
  updatedAt: "2026-11-12T10:00:00Z",
  pin: pluginPreview.pin,
  id: "0b0c6d8e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
  scope: "account",
  name: "descript",
  license: "Apache-2.0",
  skills: [
    {
      name: "edit-video",
      description: "Edit a Descript project",
      modelInvocable: true,
      userInvocable: true,
    },
  ],
  enabled: true,
}

describe("plugin schemas", () => {
  it("reads a marketplace preview with null and missing lists", () => {
    const parsed = PluginPreviewSchema.parse(marketplacePreview)
    expect(parsed.plugin).toBeUndefined()
    expect(parsed.pin).toBeUndefined()
    expect(parsed.catalog.problems).toEqual([])
    expect(parsed.catalog.entries).toHaveLength(3)
    const [local, remote, unsupported] = parsed.catalog.entries
    expect(local.summary?.components).toEqual([])
    expect(remote.formats).toEqual([])
    expect(remote.summary).toBeUndefined()
    expect(remote.author).toEqual({})
    expect(unsupported.source.reason).toBe("npm sources aren't supported")
  })

  it("reads a chosen plugin with skills, components and notices", () => {
    const parsed = PluginPreviewSchema.parse(pluginPreview)
    expect(parsed.catalog.entries).toEqual([])
    const plugin = parsed.plugin!
    expect(plugin.skills.map((skill) => skill.status)).toEqual([
      "importable",
      "deferred",
    ])
    expect(plugin.skills[0].scripts).toEqual([])
    expect(plugin.skills[1].files).toEqual([])
    expect(plugin.skills[1].markdown).toBeUndefined()
    expect(plugin.components[0].paths).toEqual([])
    expect(plugin.problems).toEqual([])
    expect(plugin.mcpServers[0].url).toBe("https://api.descript.com/v2/mcp")
  })

  it("keeps a pin exactly as the preview returned it, new fields included", () => {
    const pin = { ...pluginPreview.pin, ref: "main", catalogPath: "x" }
    expect(PluginPinSchema.parse(pin)).toEqual(pin)
  })

  it("reads installs and bundles, and a single install's outline", () => {
    const list = PluginListSchema.parse({
      installs: [installed],
      bundles: [
        {
          app: "netlify",
          appMcpUrl: "https://netlify-mcp.netlify.app/mcp",
          repository: "https://github.com/netlify/context-and-tools",
          commit: "905256ef236890a842be1ff1c5fd6bb07baa1890",
          plugin: "netlify-skills",
          reviewed: "DITTO-1580, 2026-11-12",
          mcpUrls: ["https://mcp.netlify.com/mcp"],
        },
      ],
    })
    expect(list.installs[0].officialApp).toBeUndefined()
    expect(list.installs[0].plugin).toBeUndefined()
    expect(list.bundles[0].app).toBe("netlify")
    // Nil slices on an empty account.
    expect(PluginListSchema.parse({ installs: null, bundles: null })).toEqual({
      installs: [],
      bundles: [],
    })
    const one = InstalledPluginSchema.parse({
      ...installed,
      officialApp: "netlify",
      skills: null,
      plugin: { ...pluginPreview.plugin, skills: null },
    })
    expect(one.skills).toEqual([])
    expect(one.plugin?.skills).toEqual([])
  })

  it("reads every update status", () => {
    expect(PluginUpdateSchema.parse({ status: "current" })).toEqual({
      status: "current",
      latest: undefined,
      diff: undefined,
    })
    const update = PluginUpdateSchema.parse({
      status: "reinstall",
      latest: { ...pluginPreview.pin, commit: "f".repeat(40) },
      diff: {
        from: pluginPreview.plugin.source,
        to: { ...pluginPreview.plugin.source, commit: "f".repeat(40) },
        digest: "sha256:dd",
        license: { from: "Apache-2.0", to: "MIT" },
        mcpServers: [
          {
            name: "descript",
            change: "changed",
            from: "https://api.descript.com/v2/mcp",
            to: "https://mcp.example.com/mcp",
            hostChanged: true,
          },
          { name: "local", change: "added", to: "stdio: node server.js" },
        ],
        code: [{ path: "skills/render/scripts/render.sh", change: "added" }],
        skills: [
          {
            name: "edit-video",
            change: "changed",
            fromStatus: "importable",
            toStatus: "importable",
            patch: "--- a\n+++ b\n",
          },
        ],
        reinstall: ["licence changed from Apache-2.0 to MIT"],
      },
    })
    expect(update.diff?.mcpServers.map((server) => server.hostChanged)).toEqual(
      [true, false]
    )
    expect(update.diff?.blocked).toBeUndefined()
    expect(update.diff?.author).toBeUndefined()
  })

  it("refuses a response that breaks the contract", () => {
    expect(
      PluginPreviewSchema.safeParse({ catalog: { name: "x" } }).success
    ).toBe(false)
    expect(
      PluginUpdateSchema.safeParse({ status: "available", diff: { digest: 1 } })
        .success
    ).toBe(false)
  })
})

describe("plugin requests", () => {
  const user = { uid: "user-a" } as User
  const company = { scope: "company", companyId: "c-1" } as const
  afterEach(() => fetchMock.mockReset())

  it("builds scope queries for reads and deletes", () => {
    expect(pluginsUrl({ scope: "account" })).toBe(
      "/api/v5/plugins?scope=account"
    )
    expect(pluginUrl("id/1", company)).toBe(
      "/api/v5/plugins/id%2F1?scope=company&companyId=c-1"
    )
    expect(pluginScopeKey(company)).toBe("company:c-1")
    expect(pluginScopeKey({ scope: "account" })).toBe("account")
  })

  it("sends the bodies the handlers decode, and nothing else", async () => {
    fetchMock.mockResolvedValue(undefined)
    const pin = PluginPinSchema.parse(pluginPreview.pin)
    await previewPlugin({ source: "wshobson/agents", plugin: "python" }, user)
    await previewPlugin({ officialApp: "netlify" }, user)
    await installPlugin({ scope: "account" }, { pin }, user)
    await installPlugin(company, { officialApp: "netlify" }, user)
    await setPluginEnabled("p1", company, false, user)
    await removePlugin("p1", company, user)
    await checkPluginUpdate("p1", { scope: "account" }, user)
    await applyPluginUpdate(
      "p1",
      company,
      { to: pin, digest: "sha256:dd", acceptReinstall: true },
      user
    )
    const calls = fetchMock.mock.calls.map(([url, , options]) => [
      url,
      (options as { method: string }).method,
      (options as { body?: unknown }).body,
    ])
    expect(calls).toEqual([
      [
        "/api/v5/plugins/preview",
        "POST",
        { source: "wshobson/agents", plugin: "python" },
      ],
      ["/api/v5/plugins/preview", "POST", { officialApp: "netlify" }],
      ["/api/v5/plugins", "POST", { scope: "account", pin }],
      [
        "/api/v5/plugins",
        "POST",
        { scope: "company", companyId: "c-1", officialApp: "netlify" },
      ],
      [
        "/api/v5/plugins/p1",
        "PATCH",
        { scope: "company", companyId: "c-1", enabled: false },
      ],
      ["/api/v5/plugins/p1?scope=company&companyId=c-1", "DELETE", undefined],
      // check-update always sends a JSON body: the handler decodes one.
      ["/api/v5/plugins/p1/check-update", "POST", { scope: "account" }],
      [
        "/api/v5/plugins/p1/update",
        "POST",
        {
          scope: "company",
          companyId: "c-1",
          to: pin,
          digest: "sha256:dd",
          acceptReinstall: true,
        },
      ],
    ])
  })
})
