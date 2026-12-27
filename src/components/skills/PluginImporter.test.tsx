/// <reference lib="dom" />
import { runSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InstalledPluginSchema, PluginPreviewSchema } from "@/api/plugins"
import { DittoBackendError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  install: vi.fn(),
  toastSuccess: vi.fn(),
}))
vi.mock("@/hooks/usePlugins", () => ({
  usePreviewPlugin: () => ({ isPending: false, mutate: mocks.preview }),
  usePluginList: () => ({
    isPending: false,
    isSuccess: true,
    isRefetchError: false,
    data: { installs: [], bundles: [] },
  }),
  useInstallPlugin: () => ({ isPending: false, mutate: mocks.install }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn(), info: vi.fn() },
}))

import { PluginImporter } from "./PluginImporter"

const repository = "https://github.com/acme/plugins"
const commit = "c".repeat(40)
const license = { spdx: "MIT", status: "allowed", source: "LICENSE" }
const entry = (name: string, description: string) => ({
  author: { name: "Acme" },
  source: { kind: "local", path: `plugins/${name}` },
  name,
  description,
  formats: ["claude"],
  summary: {
    license,
    skills: 1,
    importable: 1,
    deferred: 0,
    blocked: 0,
    components: [],
  },
})
const catalog = (kind: string, entries: ReturnType<typeof entry>[]) => ({
  owner: { name: "Acme" },
  repository,
  commit,
  kind,
  name: "Acme plugins",
  formats: ["claude"],
  entries,
  problems: [],
})
const marketplace = PluginPreviewSchema.parse({
  catalog: catalog("marketplace", [
    entry("reports", "Weekly reports."),
    // A malformed marketplace can repeat a name.
    entry("dup", "The first one."),
    entry("dup", "The second one."),
  ]),
})
const single = PluginPreviewSchema.parse({
  catalog: catalog("plugin", [entry("reports", "Weekly reports.")]),
  plugin: {
    author: { name: "Acme" },
    license,
    source: { repository, commit },
    name: "reports",
    formats: ["claude"],
    skills: [
      {
        license,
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
  },
  pin: { repository, commit, plugin: "reports", pluginCommit: commit },
})

async function previewSource(source: string) {
  const field = screen.getByRole("textbox", { name: "GitHub repository" })
  await fireEvent.input(field, { target: { value: source } })
  await fireEvent.click(screen.getByRole("button", { name: "Preview" }))
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => cleanup())

describe("PluginImporter", () => {
  it("keeps the browsed catalog when a new preview fails", async () => {
    mocks.preview.mockResolvedValueOnce(marketplace).mockRejectedValueOnce(
      new DittoBackendError({
        status: 404,
        code: "plugin_source_not_found",
        message: "not found",
        action: "fix_input",
      })
    )
    render(() => <PluginImporter organizations={[]} />)
    await previewSource("acme/plugins")
    expect(
      await screen.findByText("Choose a plugin to review")
    ).toBeInTheDocument()
    await previewSource("acme/missing")
    expect(
      await screen.findByText("Couldn't read that repository")
    ).toBeInTheDocument()
    expect(screen.getByText("Choose a plugin to review")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Review reports" })
    ).toBeInTheDocument()
  })

  it("marks only the chosen row as loading when names repeat", async () => {
    mocks.preview
      .mockResolvedValueOnce(marketplace)
      .mockReturnValueOnce(new Promise(() => {}))
    render(() => <PluginImporter organizations={[]} />)
    await previewSource("acme/plugins")
    await screen.findByText("Choose a plugin to review")
    const [first, second] = screen.getAllByRole("button", {
      name: "Review dup",
    })
    await fireEvent.click(first)
    await waitFor(() => expect(first).toHaveAttribute("aria-busy", "true"))
    expect(second).toHaveAttribute("aria-busy", "false")
    expect(mocks.preview).toHaveBeenLastCalledWith({
      source: "acme/plugins",
      plugin: "dup",
    })
  })

  it("goes back to the list on Escape, then leaves Escape to Settings (DITTO-4389)", async () => {
    mocks.preview
      .mockResolvedValueOnce(marketplace)
      .mockResolvedValueOnce(single)
    render(() => <PluginImporter organizations={[]} />)
    await previewSource("acme/plugins")
    await fireEvent.click(
      await screen.findByRole("button", { name: "Review reports" })
    )
    await screen.findByTestId("plugin-review")

    expect(runSettingsEscapeStep()).toBe(true)
    await waitFor(() =>
      expect(screen.queryByTestId("plugin-review")).toBeNull()
    )
    expect(
      screen.getByRole("button", { name: "Review reports" })
    ).toBeInTheDocument()
    expect(runSettingsEscapeStep()).toBe(false)
  })

  it("closes a single plugin's review on Escape and focuses the field", async () => {
    mocks.preview.mockResolvedValueOnce(single)
    render(() => <PluginImporter organizations={[]} />)
    await previewSource("acme/reports")
    await screen.findByTestId("plugin-review")

    expect(runSettingsEscapeStep()).toBe(true)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "GitHub repository" })
      )
    )
    expect(screen.queryByTestId("plugin-review")).toBeNull()
  })

  it("returns focus to the field after installing a single plugin", async () => {
    mocks.preview.mockResolvedValueOnce(single)
    mocks.install.mockResolvedValue(
      InstalledPluginSchema.parse({
        id: "install-1",
        scope: "account",
        name: "reports",
        license: "MIT",
        skills: [],
        enabled: true,
        installedAt: "2026-11-13T00:00:00Z",
        updatedAt: "2026-11-13T00:00:00Z",
        pin: { repository, commit, plugin: "reports", pluginCommit: commit },
      })
    )
    render(() => <PluginImporter organizations={[]} />)
    await previewSource("acme/reports")
    await fireEvent.click(await screen.findByTestId("plugin-install"))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled())
    // The review that held focus is gone; nothing else is left to land on.
    await waitFor(() =>
      expect(screen.queryByTestId("plugin-review")).toBeNull()
    )
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "GitHub repository" })
      )
    )
  })
})
