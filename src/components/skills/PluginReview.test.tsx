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
  openExternal: vi.fn(),
  copy: vi.fn(async (_text: string) => true),
  // What the chosen scope's install list reads as: still loading, or loaded
  // with these plugin names.
  list: { pending: false, names: [] as string[] },
}))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copy,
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
  mocks.openExternal.mockResolvedValue({ ok: false })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("PluginReview", () => {
  it.each(["click", "auxclick"])(
    "keeps approved source links on the Desktop browser handoff (%s)",
    async (type) => {
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: mocks.openExternal,
      })
      mocks.openExternal.mockResolvedValue({ ok: true })
      render(() => (
        <PluginReview
          plugin={plugin}
          install={{ kind: "pin", pin }}
          organizations={[]}
          onInstalled={mocks.installed}
          onChanged={vi.fn()}
        />
      ))
      expect(
        fireEvent(
          screen.getByRole("link", { name: /^acme\/plugins/ }),
          new MouseEvent(type, {
            button: type === "auxclick" ? 1 : 0,
            bubbles: true,
            cancelable: true,
          })
        )
      ).toBe(false)
      await waitFor(() => expect(mocks.openExternal).toHaveBeenCalledOnce())
      expect(mocks.openExternal).toHaveBeenCalledWith(
        `${repository}/tree/${commit}/plugins/reports`
      )
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
      expect(mocks.install).not.toHaveBeenCalled()
    }
  )

  it("removes a link recovery when the reviewed plugin changes", async () => {
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: mocks.openExternal,
    })
    const [review, setReview] = createSignal({
      ...plugin,
      homepage: "https://example.com/old-plugin",
    })
    render(() => (
      <PluginReview
        plugin={review()}
        install={{ kind: "pin", pin }}
        organizations={[]}
        onInstalled={mocks.installed}
        onChanged={vi.fn()}
      />
    ))
    await fireEvent.click(screen.getByRole("link", { name: "Homepage" }))
    await screen.findByRole("button", { name: "Copy link" })
    setReview({ ...plugin, homepage: "https://example.com/new-plugin" })
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
    )
    expect(mocks.copy).not.toHaveBeenCalled()
  })

  it.each(
    ["Acme", "Homepage"].flatMap((name) =>
      [
        {},
        { metaKey: true },
        { ctrlKey: true },
        { shiftKey: true },
        { button: 1 },
      ].map((modifiers) => ({ name, modifiers }))
    )
  )(
    "recovers a blocked Desktop $name link inside the review with $modifiers",
    async ({ name, modifiers }) => {
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: mocks.openExternal,
      })
      const author = "https://author.example/about?source=review#bio"
      const homepage = "https://example.com/plugin?source=review#install"
      render(() => (
        <PluginReview
          plugin={{
            ...plugin,
            author: { name: "Acme", url: author },
            homepage,
          }}
          install={{ kind: "pin", pin }}
          organizations={[]}
          onInstalled={mocks.installed}
          onChanged={vi.fn()}
        />
      ))
      const link = screen.getByRole("link", { name })
      if ("button" in modifiers) {
        expect(
          fireEvent(
            link,
            new MouseEvent("auxclick", {
              button: 1,
              bubbles: true,
              cancelable: true,
            })
          )
        ).toBe(false)
      } else await fireEvent.click(link, modifiers)
      const copy = await screen.findByRole("button", { name: "Copy link" })
      expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(
        name === "Acme" ? author : homepage
      )
      await fireEvent.click(copy)
      await waitFor(() =>
        expect(mocks.copy).toHaveBeenCalledExactlyOnceWith(
          name === "Acme" ? author : homepage
        )
      )
      expect(await screen.findByText("Link copied")).toBeInTheDocument()
      expect(screen.getByTestId("plugin-review")).toBeVisible()
      expect(mocks.install).not.toHaveBeenCalled()
    }
  )

  it.each(["Acme", "Homepage"])(
    "keeps web middle-clicks native for %s",
    (name) => {
      render(() => (
        <PluginReview
          plugin={{
            ...plugin,
            author: { name: "Acme", url: "https://example.com/author" },
            homepage: "https://example.com/plugin",
          }}
          install={{ kind: "pin", pin }}
          organizations={[]}
          onInstalled={mocks.installed}
          onChanged={vi.fn()}
        />
      ))
      expect(
        fireEvent(
          screen.getByRole("link", { name }),
          new MouseEvent("auxclick", {
            button: 1,
            bubbles: true,
            cancelable: true,
          })
        )
      ).toBe(true)
      expect(mocks.openExternal).not.toHaveBeenCalled()
      expect(mocks.install).not.toHaveBeenCalled()
    }
  )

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
})
