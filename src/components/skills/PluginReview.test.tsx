/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Company } from "@/api/companies"
import { PluginPinSchema, PluginSchema } from "@/api/plugins"

const mocks = vi.hoisted(() => ({
  install: vi.fn(),
  installed: vi.fn(),
  // What the chosen scope's install list reads as: still loading, or loaded
  // with these plugin names.
  list: { pending: false, names: [] as string[] },
}))
vi.mock("@/hooks/usePlugins", () => ({
  usePluginList: () => ({
    get isPending() {
      return mocks.list.pending
    },
    get isSuccess() {
      return !mocks.list.pending
    },
    isRefetchError: false,
    get data() {
      return mocks.list.pending
        ? undefined
        : {
            installs: mocks.list.names.map((name) => ({ name })),
            bundles: [],
          }
    },
  }),
  useInstallPlugin: () => ({ isPending: false, mutate: mocks.install }),
}))

import { PluginReview } from "./PluginReview"

const repository = "https://github.com/acme/plugins"
const commit = "c".repeat(40)
const plugin = PluginSchema.parse({
  author: { name: "Acme" },
  license: { spdx: "MIT", status: "allowed", source: "LICENSE" },
  source: { repository, commit, path: "plugins/reports" },
  name: "reports",
  formats: ["claude"],
  skills: [
    {
      license: { spdx: "MIT", status: "allowed", source: "LICENSE" },
      name: "weekly",
      description: "Write the weekly report.",
      path: "skills/weekly",
      markdown: "Summarize the week.",
      digest: "sha256:x",
      status: "importable",
      modelInvocable: true,
      userInvocable: true,
    },
  ],
})
const pin = PluginPinSchema.parse({
  repository,
  commit,
  plugin: "reports",
  pluginCommit: commit,
})
const company = (id: string, name: string) =>
  ({ id, name, kind: "company", role: "owner" }) as Company

beforeEach(() => {
  vi.clearAllMocks()
  mocks.list.pending = false
  mocks.list.names = []
  mocks.install.mockResolvedValue({ id: "i", name: "reports" })
})
afterEach(() => cleanup())

describe("PluginReview", () => {
  it("installs to the account when the chosen organization leaves the list", async () => {
    const [organizations, setOrganizations] = createSignal([
      company("acme", "Acme"),
      company("globex", "Globex"),
    ])
    render(() => (
      <PluginReview
        plugin={plugin}
        install={{ kind: "pin", pin }}
        organizations={organizations()}
        onInstalled={mocks.installed}
        onChanged={vi.fn()}
      />
    ))
    await fireEvent.click(screen.getByRole("radio", { name: /Globex/ }))
    expect(screen.getByRole("radio", { name: /Globex/ })).toBeChecked()
    // A role change or refetch drops Globex: the account is what is selected,
    // and what the install uses.
    setOrganizations([company("acme", "Acme")])
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: /My account/ })).toBeChecked()
    )
    await fireEvent.click(screen.getByTestId("plugin-install"))
    await waitFor(() =>
      expect(mocks.install).toHaveBeenCalledWith({
        scope: { scope: "account" },
        install: { pin },
      })
    )
  })

  it("waits for the chosen scope's list before offering install", async () => {
    mocks.list.pending = true
    render(() => (
      <PluginReview
        plugin={plugin}
        install={{ kind: "pin", pin }}
        organizations={[]}
        onInstalled={mocks.installed}
        onChanged={vi.fn()}
      />
    ))
    const button = screen.getByTestId("plugin-install")
    expect(button).toBeDisabled()
    await fireEvent.click(button)
    expect(mocks.install).not.toHaveBeenCalled()
    cleanup()

    mocks.list.pending = false
    render(() => (
      <PluginReview
        plugin={plugin}
        install={{ kind: "pin", pin }}
        organizations={[]}
        onInstalled={mocks.installed}
        onChanged={vi.fn()}
      />
    ))
    expect(screen.getByTestId("plugin-install")).toBeEnabled()
  })

  it("points an app's dialog to Settings, not to a list it does not show", () => {
    mocks.list.names = ["reports"]
    render(() => (
      <PluginReview
        plugin={plugin}
        install={{ kind: "officialApp", app: "netlify" }}
        organizations={[company("acme", "Acme")]}
        onInstalled={mocks.installed}
        onChanged={vi.fn()}
      />
    ))
    expect(
      screen.getByText(
        "Already installed for your account. Check it for updates in Settings › Skills."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/in the list below/)).toBeNull()
    // An app's bundle installs for the account only.
    expect(screen.queryByRole("radio")).toBeNull()
    expect(screen.getByTestId("plugin-install")).toBeDisabled()
  })

  // DITTO-4099: these rows showed issue keys and notes for our own team.
  it("says why parts were left out without internal notes", () => {
    const [weekly] = plugin.skills
    const { container } = render(() => (
      <PluginReview
        plugin={{
          ...plugin,
          skills: [
            weekly!,
            {
              ...weekly!,
              name: "dedupe",
              status: "deferred",
              reason:
                "ships 1 script(s) (dedupe.py); running skill scripts needs the sandbox in a later slice",
              followup: "DITTO-2761",
              scripts: ["dedupe.py"],
            },
            {
              ...weekly!,
              name: "docx",
              status: "blocked",
              reason: "held since DITTO-1580 was reviewed",
            },
            {
              ...weekly!,
              name: "closed",
              status: "blocked",
              reason: "Ditto refuses licence LicenseRef-proprietary.",
            },
          ],
          components: [
            {
              kind: "mcp_remote",
              status: "separate",
              reason: "the URL is kept so a change is flagged",
              followup: "DITTO-2766",
              paths: [".mcp.json"],
            },
            {
              kind: "rules",
              status: "deferred",
              reason: "Cursor rules need the instruction review path",
              followup: "DITTO-2764",
              paths: [],
            },
            {
              kind: "something_new",
              status: "deferred",
              reason: "Not available yet.",
              paths: [],
            },
          ],
        }}
        install={{ kind: "pin", pin }}
        organizations={[]}
        onInstalled={mocks.installed}
        onChanged={vi.fn()}
      />
    ))
    for (const reason of [
      "This skill needs scripts that Ditto can't run yet.",
      "Ditto is still reviewing this, so it can't be imported yet.",
      "Ditto refuses licence LicenseRef-proprietary.",
      "Connect these in Connectors or Custom tools (MCP).",
      "Rules apply to every message, so Ditto doesn't import them yet.",
      "Not available yet.",
    ]) {
      expect(screen.getByText(reason)).toBeInTheDocument()
    }
    expect(container).not.toHaveTextContent(
      /DITTO-\d|Follow-up|later slice|review path|flagged/
    )
  })

  it("names each skill in its own controls and reads organizations apart", () => {
    const [weekly] = plugin.skills
    render(() => (
      <PluginReview
        plugin={{
          ...plugin,
          skills: [
            weekly!,
            {
              ...weekly!,
              name: "monthly",
              files: [{ path: "a.md", digest: "sha256:a", text: "A" }],
              notCarried: ["run.sh", "check.sh"],
            },
          ],
        }}
        install={{ kind: "pin", pin }}
        organizations={[company("acme", "Acme")]}
        onInstalled={mocks.installed}
        onChanged={vi.fn()}
      />
    ))
    const summary = (name: string) =>
      document.querySelector(`summary[aria-label="${name}"]`)
    expect(summary("Show SKILL.md for weekly")).toHaveTextContent(
      /^Show SKILL\.md$/
    )
    expect(summary("Show SKILL.md for monthly")).not.toBeNull()
    expect(
      summary("1 reference file, loaded when needed for monthly")
    ).not.toBeNull()
    expect(summary("2 files left behind for monthly")).not.toBeNull()
    expect(
      screen.getByRole("radio", { name: "Acme, Organization" })
    ).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: "My account" })).toBeChecked()
  })
})
