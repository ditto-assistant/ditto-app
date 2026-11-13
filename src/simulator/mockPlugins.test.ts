import { beforeEach, describe, expect, it } from "vitest"
import {
  InstalledPluginSchema,
  PluginListSchema,
  PluginPreviewSchema,
  PluginUpdateSchema,
} from "@/api/plugins"
import { entryState, planUpdate, updateRequest } from "@/lib/pluginSkills"
import { handleMockPlugins, resetSimulatorPlugins } from "./mockPlugins"
import { resetWorkspaceSimulatorState } from "./routes/workspaceState"

const call = (
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
  body?: unknown
) => {
  const result = handleMockPlugins(path, { method, body })
  if (!result) throw new Error(`unhandled ${method} ${path}`)
  return result
}

beforeEach(() => {
  resetSimulatorPlugins()
  resetWorkspaceSimulatorState()
})

describe("simulator plugin store", () => {
  it("leaves other routes alone", () => {
    expect(handleMockPlugins("/api/v5/pluginsx")).toBeNull()
    expect(handleMockPlugins("/api/v5/chat-agents/main/skills")).toBeNull()
  })

  it("lists a marketplace whose entries cover every review state", () => {
    const response = call("/api/v5/plugins/preview", "POST", {
      source: "northwind-labs/agent-plugins",
    })
    expect(response.status).toBe(200)
    const preview = PluginPreviewSchema.parse(response.body)
    expect(preview.plugin).toBeUndefined()
    expect(preview.catalog.entries.map((e) => entryState(e).kind)).toEqual([
      "importable",
      "importable",
      "nothing",
      "inspect",
      "unsupported",
    ])
    const [, cleanup, design] = preview.catalog.entries
    expect(cleanup.summary).toMatchObject({ importable: 1, deferred: 2 })
    expect(design.summary?.license.status).toBe("refused")
  })

  it("reads every listed plugin through the contract", () => {
    for (const plugin of [
      "release-notes",
      "data-cleanup",
      "design-review",
      "issue-triage",
    ]) {
      const preview = PluginPreviewSchema.parse(
        call("/api/v5/plugins/preview", "POST", {
          source: "northwind-labs/agent-plugins",
          plugin,
        }).body
      )
      expect(preview.plugin?.name).toBe(plugin)
      expect(preview.pin).toMatchObject({
        plugin,
        pluginCommit: preview.plugin?.source.commit,
      })
    }
    for (const plugin of ["nope", "constructor", "__proto__", "toString"])
      expect(
        call("/api/v5/plugins/preview", "POST", {
          source: "northwind-labs/agent-plugins",
          plugin,
        }).body
      ).toMatchObject({ code: "plugin_unknown" })
  })

  it("answers a single plugin, and a missing repository, as the backend does", () => {
    const single = PluginPreviewSchema.parse(
      call("/api/v5/plugins/preview", "POST", {
        source: "northwind-labs/standup-notes",
      }).body
    )
    expect(single.catalog.kind).toBe("plugin")
    expect(single.plugin?.name).toBe("standup-notes")
    const missing = call("/api/v5/plugins/preview", "POST", {
      source: "northwind-labs/missing",
    })
    expect(missing.status).toBe(404)
    expect(missing.body).toMatchObject({ code: "plugin_source_not_found" })
  })

  it("installs exactly a previewed pin and refuses a stale one", () => {
    const preview = PluginPreviewSchema.parse(
      call("/api/v5/plugins/preview", "POST", {
        source: "northwind-labs/agent-plugins",
        plugin: "data-cleanup",
      }).body
    )
    const stale = call("/api/v5/plugins", "POST", {
      scope: "account",
      pin: { ...preview.pin, pluginCommit: "0".repeat(40) },
    })
    expect(stale.body).toMatchObject({ code: "plugin_changed" })
    const created = call("/api/v5/plugins", "POST", {
      scope: "account",
      pin: preview.pin,
    })
    expect(created.status).toBe(201)
    const install = InstalledPluginSchema.parse(created.body)
    // Only the importable skill is indexed; the review's text is not echoed.
    expect(install.skills.map((s) => s.name)).toEqual(["csv-conventions"])
    expect(install.plugin?.skills.every((s) => !s.markdown)).toBe(true)
    expect(
      call("/api/v5/plugins", "POST", { scope: "account", pin: preview.pin })
        .body
    ).toMatchObject({ code: "plugin_already_installed" })
  })

  it("refuses a plugin with nothing importable", () => {
    const preview = PluginPreviewSchema.parse(
      call("/api/v5/plugins/preview", "POST", {
        source: "northwind-labs/agent-plugins",
        plugin: "design-review",
      }).body
    )
    expect(
      call("/api/v5/plugins", "POST", { scope: "account", pin: preview.pin })
    ).toMatchObject({ status: 422, body: { code: "plugin_not_importable" } })
  })

  it("lists installs and the Netlify bundle, and installs the bundle", () => {
    const list = PluginListSchema.parse(
      call("/api/v5/plugins?scope=account").body
    )
    expect(list.installs.map((i) => i.name)).toEqual(["release-notes"])
    expect(list.installs[0].plugin).toBeUndefined()
    expect(list.bundles).toEqual([
      expect.objectContaining({ app: "netlify", plugin: "netlify-skills" }),
    ])
    const review = PluginPreviewSchema.parse(
      call("/api/v5/plugins/preview", "POST", { officialApp: "netlify" }).body
    )
    expect(review.plugin?.mcpServers.map((s) => s.url)).toEqual(
      list.bundles[0].mcpUrls
    )
    const installed = InstalledPluginSchema.parse(
      call("/api/v5/plugins", "POST", {
        scope: "account",
        officialApp: "netlify",
      }).body
    )
    expect(installed.officialApp).toBe("netlify")
  })

  it("shows an update that moves an MCP host as a new install", () => {
    const update = PluginUpdateSchema.parse(
      call("/api/v5/plugins/sim-plugin-release-notes/check-update", "POST", {
        scope: "account",
      }).body
    )
    const plan = planUpdate(update)
    expect(plan.kind).toBe("reinstall")
    if (plan.kind !== "reinstall") throw new Error("expected a reinstall")
    expect(plan.diff.mcpServers[0]).toMatchObject({ hostChanged: true })
    expect(plan.diff.skills[0].patch).toContain("+Skip dependency bumps")

    const path = "/api/v5/plugins/sim-plugin-release-notes/update"
    const unconfirmed = updateRequest(plan, { reinstallConfirmed: false })
    expect(unconfirmed).toBe(undefined)
    expect(
      call(path, "POST", {
        scope: "account",
        to: plan.to,
        digest: plan.diff.digest,
      }).body
    ).toMatchObject({ code: "plugin_reinstall_required" })
    expect(
      call(path, "POST", {
        scope: "account",
        to: plan.to,
        digest: "sha256:other",
        acceptReinstall: true,
      }).body
    ).toMatchObject({ code: "plugin_changed" })
    const applied = InstalledPluginSchema.parse(
      call(path, "POST", {
        scope: "account",
        ...updateRequest(plan, { reinstallConfirmed: true }),
      }).body
    )
    expect(applied.pin.pluginCommit).toBe(plan.to.pluginCommit)
    expect(
      PluginUpdateSchema.parse(
        call("/api/v5/plugins/sim-plugin-release-notes/check-update", "POST", {
          scope: "account",
        }).body
      ).status
    ).toBe("current")
  })

  it("turns an install off and removes it", () => {
    const path = "/api/v5/plugins/sim-plugin-release-notes"
    expect(
      call(path, "PATCH", { scope: "account", enabled: false }).status
    ).toBe(204)
    expect(
      InstalledPluginSchema.parse(call(`${path}?scope=account`).body).enabled
    ).toBe(false)
    expect(call(`${path}?scope=account`, "DELETE").status).toBe(204)
    expect(call(`${path}?scope=account`).status).toBe(404)
  })

  it("keeps organization installs apart from the account's", () => {
    const company = "/api/v5/plugins?scope=company&companyId=sim-company"
    expect(PluginListSchema.parse(call(company).body).installs).toEqual([])
    expect(
      call(
        "/api/v5/plugins/sim-plugin-release-notes?scope=company&companyId=sim-company"
      ).status
    ).toBe(404)
    expect(call("/api/v5/plugins?scope=company&companyId=nope").status).toBe(
      404
    )
    expect(
      call("/api/v5/plugins?scope=account&companyId=sim-company").status
    ).toBe(400)
  })
})
