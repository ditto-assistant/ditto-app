/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InstalledPluginSchema, PluginUpdateSchema } from "@/api/plugins"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  apply: vi.fn(),
  toastSuccess: vi.fn(),
  closed: vi.fn(),
}))
vi.mock("@/hooks/usePlugins", () => ({
  useCheckPluginUpdate: () => ({ isPending: false, mutate: mocks.check }),
  useApplyPluginUpdate: () => ({ isPending: false, mutate: mocks.apply }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn(), info: vi.fn() },
}))

import { PluginUpdateDialog } from "./PluginUpdateDialog"

const repository = "https://github.com/acme/plugins"
const OLD = "a".repeat(40)
const NEW = "b".repeat(40)
const installed = InstalledPluginSchema.parse({
  id: "install-1",
  scope: "account",
  name: "release-notes",
  license: "MIT",
  skills: [],
  enabled: true,
  installedAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  pin: { repository, commit: OLD, plugin: "release-notes", pluginCommit: OLD },
})
const latest = {
  repository,
  commit: NEW,
  plugin: "release-notes",
  pluginCommit: NEW,
}
const diff = (fields: Record<string, unknown> = {}) => ({
  from: { repository, commit: OLD },
  to: { repository, commit: NEW },
  digest: "sha256:reviewed",
  skills: [
    {
      name: "draft-release-notes",
      change: "changed",
      fromStatus: "importable",
      toStatus: "importable",
      patch: "--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n",
    },
  ],
  ...fields,
})
const hostMove = {
  mcpServers: [
    {
      name: "release-feed",
      change: "changed",
      from: "https://feed.acme.example/mcp",
      to: "https://feed.other.example/mcp",
      hostChanged: true,
    },
  ],
  reinstall: ["MCP server release-feed moved to feed.other.example"],
}

function show() {
  render(() => (
    <PluginUpdateDialog
      installed={installed}
      scope={{ scope: "account" }}
      onClose={mocks.closed}
    />
  ))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.apply.mockResolvedValue(installed)
})
afterEach(() => cleanup())

describe("PluginUpdateDialog", () => {
  it("says an install is up to date and offers nothing to apply", async () => {
    mocks.check.mockResolvedValue(
      PluginUpdateSchema.parse({ status: "current" })
    )
    show()
    expect(
      await screen.findByText(
        "Up to date. This is the newest version upstream."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Apply update" })).toBeNull()
    expect(mocks.check).toHaveBeenCalledWith({
      id: "install-1",
      scope: { scope: "account" },
    })
  })

  it("applies an available update with the digest it showed", async () => {
    mocks.check.mockResolvedValue(
      PluginUpdateSchema.parse({ status: "available", latest, diff: diff() })
    )
    show()
    const apply = await screen.findByRole("button", { name: "Apply update" })
    await fireEvent.click(apply)
    await waitFor(() =>
      expect(mocks.apply).toHaveBeenCalledWith({
        id: "install-1",
        scope: { scope: "account" },
        update: { to: latest, digest: "sha256:reviewed" },
      })
    )
    await waitFor(() => expect(mocks.closed).toHaveBeenCalled())
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Updated release-notes")
  })

  it("makes a moved MCP host an explicit new install", async () => {
    mocks.check.mockResolvedValue(
      PluginUpdateSchema.parse({
        status: "reinstall",
        latest,
        diff: diff(hostMove),
      })
    )
    show()
    expect(
      await screen.findByText("This update counts as a new install")
    ).toBeInTheDocument()
    expect(
      screen.getByText("MCP server release-feed moved to feed.other.example")
    ).toBeInTheDocument()
    expect(screen.getByText("New host")).toBeInTheDocument()
    const install = screen.getByRole("button", { name: "Install new version" })
    expect(install).toBeDisabled()
    await fireEvent.click(install)
    expect(mocks.apply).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("checkbox", {
        name: "I reviewed these changes and want to install this version.",
      })
    )
    await waitFor(() => expect(install).toBeEnabled())
    await fireEvent.click(install)
    await waitFor(() =>
      expect(mocks.apply).toHaveBeenCalledWith({
        id: "install-1",
        scope: { scope: "account" },
        update: {
          to: latest,
          digest: "sha256:reviewed",
          acceptReinstall: true,
        },
      })
    )
  })

  it("checks again when the plugin moved while it was being reviewed", async () => {
    mocks.check
      .mockResolvedValueOnce(
        PluginUpdateSchema.parse({ status: "available", latest, diff: diff() })
      )
      .mockResolvedValueOnce(
        PluginUpdateSchema.parse({
          status: "reinstall",
          latest,
          diff: diff({ ...hostMove, digest: "sha256:newer" }),
        })
      )
    mocks.apply.mockRejectedValue(
      new DittoBackendError({
        status: 409,
        code: "plugin_changed",
        message: "the plugin changed upstream since it was previewed",
      })
    )
    show()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Apply update" })
    )
    expect(
      await screen.findByText("This update counts as a new install")
    ).toBeInTheDocument()
    expect(mocks.check).toHaveBeenCalledTimes(2)
    expect(
      screen.getByText(
        "The plugin changed upstream while you were reviewing. These are its latest changes."
      )
    ).toBeInTheDocument()
    expect(mocks.closed).not.toHaveBeenCalled()
  })

  it("explains a blocked update and keeps the installed version", async () => {
    mocks.check.mockResolvedValue(
      PluginUpdateSchema.parse({
        status: "blocked",
        latest,
        diff: diff({ blocked: "the new version has no importable skills" }),
      })
    )
    show()
    expect(
      await screen.findByText("This update can't be installed")
    ).toBeInTheDocument()
    expect(
      screen.getByText("the new version has no importable skills")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Apply update" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Install new version" })
    ).toBeNull()
  })

  it("shows a failed check with a retry", async () => {
    mocks.check
      .mockRejectedValueOnce(
        new DittoBackendError({
          status: 502,
          code: "plugin_source_unavailable",
          message: "upstream body",
          action: "retry",
        })
      )
      .mockResolvedValueOnce(PluginUpdateSchema.parse({ status: "current" }))
    show()
    expect(
      await screen.findByText("Couldn't check release-notes for updates")
    ).toBeInTheDocument()
    expect(screen.queryByText(/upstream body/)).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByText(
        "Up to date. This is the newest version upstream."
      )
    ).toBeInTheDocument()
  })

  it("drops the moved-upstream notice when a retry answers a different check", async () => {
    mocks.check
      .mockResolvedValueOnce(
        PluginUpdateSchema.parse({ status: "available", latest, diff: diff() })
      )
      .mockRejectedValueOnce(
        new DittoBackendError({
          status: 502,
          code: "plugin_source_unavailable",
          message: "upstream body",
          action: "retry",
        })
      )
      .mockResolvedValueOnce(PluginUpdateSchema.parse({ status: "current" }))
    mocks.apply.mockRejectedValue(
      new DittoBackendError({
        status: 409,
        code: "plugin_changed",
        message: "the plugin changed upstream since it was previewed",
      })
    )
    show()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Apply update" })
    )
    expect(
      await screen.findByText("Couldn't check release-notes for updates")
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByText(
        "Up to date. This is the newest version upstream."
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText(
        "The plugin changed upstream while you were reviewing. These are its latest changes."
      )
    ).toBeNull()
  })
})
