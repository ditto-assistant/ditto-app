import { render } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  SETTINGS_SECTION_ORDER,
  settingsHeadingForTab,
  settingsNavItems,
  settingsNavTitleForTab,
  settingsPageIdForTab,
  settingsPages,
  settingsPageTitleForTab,
  type SettingsSection,
  settingsSectionLabel,
  settingsTabLabel,
  visibleSettingsNavItems,
  visibleSettingsTabItems,
} from "./settingsNav"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { SETTINGS_TABS } from "@/lib/navigationSpaces"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"

const mocks = vi.hoisted(() => ({
  isNative: false,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

beforeEach(() => {
  mocks.isNative = false
  delete window.dittoDesktop
})

afterEach(() => {
  delete window.dittoDesktop
})

describe("settingsHeadingForTab", () => {
  it("names each tab by the page heading the nav shows (QA-34)", () => {
    expect(settingsHeadingForTab("preferences")).toBe("General")
    expect(settingsHeadingForTab("general")).toBe("Account")
    expect(settingsHeadingForTab("usage")).toBe("Billing")
    expect(settingsHeadingForTab("receipts")).toBe("Billing")
    expect(settingsHeadingForTab("passport")).toBe("Data controls")
    expect(settingsHeadingForTab("security")).toBe("Privacy & security")
    expect(settingsHeadingForTab("secrets")).toBe("Privacy & security")
    expect(settingsHeadingForTab("consoles")).toBe("Developer")
    expect(settingsHeadingForTab("feedback")).toBe("Help & feedback")
    expect(settingsHeadingForTab("apps")).toBe("Connectors")
  })

  it("matches the heading for quiet destinations", () => {
    // Delete account has no strip tab, so its heading is its own name.
    expect(settingsHeadingForTab("danger")).toBe(settingsTabLabel("danger"))
    // Agents opens under "Use Ditto in other apps", so it keeps the page name.
    expect(settingsHeadingForTab("agents")).toBe("Connectors")
  })

  it("titles every page by its navigation entry", () => {
    for (const item of visibleSettingsTabItems(() => true)) {
      for (const tab of item.tabs ?? []) {
        expect(settingsHeadingForTab(tab)).toBe(item.label)
      }
    }
  })
})

describe("settingsNavTitleForTab", () => {
  it("keeps the account page title explicit", () => {
    expect(settingsNavTitleForTab("general")).toBe("Profile")
  })

  it("uses the settings item label for section page titles", () => {
    expect(settingsNavTitleForTab("preferences")).toBe("Appearance")
    expect(settingsNavTitleForTab("apps")).toBe("Connectors")
    expect(settingsNavTitleForTab("agents")).toBe("Agents")
    expect(settingsNavTitleForTab("models")).toBe("Models")
    expect(settingsNavTitleForTab("usage")).toBe("Plans & usage")
    expect(settingsNavTitleForTab("friends")).toBe("Friends")
    expect(settingsNavTitleForTab("groups")).toBe("Spaces & sharing")
    expect(settingsNavTitleForTab("storage")).toBe("Private storage")
    expect(settingsNavTitleForTab("mcp")).toBe("Custom tools (MCP)")
    expect(settingsNavTitleForTab("ditto-mcp")).toBe("Use Ditto in other apps")
    expect(settingsNavTitleForTab("consoles")).toBe(
      "Admin & developer consoles"
    )
    expect(settingsNavTitleForTab("keyboard")).toBe("Keyboard shortcuts")
  })
})

// `visibleSettingsNavItems` now takes the predicate directly: there is no
// default reading a query result, because any such default is untracked and so
// silently stale. Tests supply the predicate the same way production does.
const featureOn =
  (features: Record<string, boolean>) =>
  (flag: string): boolean =>
    features[flag] === true

describe("visibleSettingsNavItems", () => {
  // apps, chat_connectors, companies and notifications are retired rollout
  // flags (always on): their destinations show with an empty feature map.
  it("shows Apps, Admin & developer consoles and Notifications with no flags", () => {
    const ids = visibleSettingsNavItems(featureOn({})).map((item) => item.id)
    expect(ids).toContain("apps")
    expect(ids).toContain("consoles")
    expect(ids).toContain("notifications")
  })

  it("shows Referrals only when its feature is enabled", () => {
    const has = (features: Record<string, boolean>): boolean =>
      visibleSettingsNavItems(featureOn(features)).some(
        (item) => item.id === "referrals"
      )
    expect(has({})).toBe(false)
    expect(has({ referrals: true })).toBe(true)
    // Referrals is reached through the Billing page's tab strip.
    expect(
      visibleSettingsTabItems(featureOn({ referrals: true }))
        .find((item) => item.label === "Billing")
        ?.tabs?.includes("referrals")
    ).toBe(true)
  })

  it("keeps core memory settings available while other flags are unresolved", () => {
    // Fail-closed is now the CALLER's contract: whoever builds the predicate
    // decides what "unresolved" means. `useFeature` returns false while the
    // query is pending, and that behaviour is covered in
    // useFeatures.reactivity.test.tsx against a real query client. Here the
    // nav's own obligation is asserted: given a predicate that reports nothing
    // on, gated destinations are hidden; ungated ones stay.
    const ids = visibleSettingsNavItems(() => false).map((item) => item.id)

    expect(ids).toContain("apps")
    expect(ids).toContain("consoles")
    expect(ids).toContain("groups")
    expect(ids).toContain("notifications")
    expect(ids).not.toContain("referrals")
    expect(ids).toContain("preferences")
  })

  it("keeps the environment-gated Dev destination out of native apps", () => {
    mocks.isNative = true

    expect(
      visibleSettingsNavItems(featureOn({})).map((item) => item.id)
    ).not.toContain("dev")
  })
})

describe("settingsNavItems", () => {
  it("uses the three-section information architecture without dropping a tab", () => {
    const expected: Record<SettingsSection, string[]> = {
      Personal: [
        "general",
        "preferences",
        "keyboard",
        "notifications",
        "friends",
        "usage",
        "receipts",
        "referrals",
        "voice",
        "security",
        "security-keys",
        "approvals",
        "storage",
        "secrets",
        "danger",
      ],
      Ditto: [
        "instructions",
        "skills",
        "groups",
        "apps",
        "agents",
        "email-sequences",
        "workflows",
        "ditto-code",
        "local-computer",
        "launcher",
        "models",
        "mcp",
        "ditto-mcp",
      ],
      More: [
        "feedback",
        "archived",
        "consoles",
        "import",
        "passport",
        "teleport",
        "dev",
        "about",
      ],
    }
    const items = settingsNavItems()
    const actual = Object.fromEntries(
      SETTINGS_SECTION_ORDER.map((section) => [
        section,
        items.filter((item) => item.section === section).map((item) => item.id),
      ])
    )

    expect(SETTINGS_SECTION_ORDER).toEqual(["Personal", "Ditto", "More"])
    expect(actual).toEqual(expected)
    // The registry includes gated destinations and keeps their IDs unique.
    expect(items).toHaveLength(36)
    expect(new Set(items.map((item) => item.id))).toHaveProperty("size", 36)
  })

  it("exposes On this computer in Ditto Desktop or with local computers enabled", () => {
    const localPage = (enabled: boolean) =>
      visibleSettingsTabItems(
        featureOn({ [FLAG_LOCAL_COMPUTERS]: enabled })
      ).find((item) => item.id === "local-computer")

    expect(localPage(false)).toBeUndefined()
    expect(localPage(true)).toMatchObject({
      label: "On this computer",
      tabs: ["local-computer"],
      section: "Ditto",
    })

    window.dittoDesktop = { local: {} } as unknown as Window["dittoDesktop"]
    const items = settingsNavItems()
    const localItem = items.find((item) => item.id === "local-computer")
    expect(localItem).toMatchObject({
      label: "On this computer",
      pageTitle: "On this computer",
      section: "Ditto",
    })
    expect(items).toHaveLength(36)
    expect(localPage(false)).toMatchObject({
      id: "local-computer",
      tabs: ["local-computer"],
      section: "Ditto",
    })
  })

  it("shows Launcher only where there is a launcher with settings", () => {
    const page = () =>
      visibleSettingsTabItems(featureOn({})).find(
        (item) => item.id === "launcher"
      )
    window.dittoDesktop = { launcher: {} } as unknown as Window["dittoDesktop"]
    expect(page()).toBeUndefined()
    window.dittoDesktop = {
      launcher: { preferences: () => {} },
    } as unknown as Window["dittoDesktop"]
    expect(page()).toMatchObject({ label: "Launcher", tabs: ["launcher"] })
  })

  it("uses implementation-shaped labels without changing destination context", () => {
    const items = settingsNavItems()

    expect(items.find((item) => item.id === "preferences")).toMatchObject({
      label: "Appearance",
      pageTitle: "Appearance",
    })
    expect(items.find((item) => item.id === "storage")).toMatchObject({
      label: "Private storage",
      pageTitle: "Private storage",
    })
    expect(items.find((item) => item.id === "mcp")).toMatchObject({
      label: "Custom tools (MCP)",
      pageTitle: "Custom tools (MCP)",
      section: "Ditto",
    })
    expect(items.find((item) => item.id === "ditto-mcp")).toMatchObject({
      label: "Use Ditto in other apps",
      pageTitle: "Use Ditto in other apps",
      section: "Ditto",
    })
    expect(items.find((item) => item.id === "consoles")).toMatchObject({
      label: "Admin consoles",
      pageTitle: "Admin & developer consoles",
    })
  })

  it("does not include the removed app-store tab", () => {
    // Cast to string: "app-store" is no longer a member of SettingsSurfaceTab,
    // so the comparison is intentional at runtime even though the type is gone.
    const ids = settingsNavItems().map((item) => item.id as string)
    expect(ids).not.toContain("app-store")
    expect(settingsNavItems().some((item) => item.label === "App Store")).toBe(
      false
    )
  })

  it("registers the secrets tab on the Privacy & security page", () => {
    const item = settingsNavItems().find((entry) => entry.id === "secrets")
    expect(item).toBeDefined()
    expect(item?.label).toBe("Secrets")
    expect(item?.section).toBe("Personal")
    expect(settingsPageTitleForTab("secrets")).toBe("Privacy & security")
  })

  it("gives encryption its own tab, first on Privacy & security", () => {
    const item = settingsNavItems().find((entry) => entry.id === "security")
    expect(item?.label).toBe("Encryption")
    expect(item?.section).toBe("Personal")
    expect(item?.aliases).toEqual(
      expect.arrayContaining(["encryption", "privacy", "security"])
    )
    expect(settingsPageTitleForTab("security")).toBe("Privacy & security")
    const page = visibleSettingsTabItems(() => true).find(
      (entry) => entry.label === "Privacy & security"
    )
    expect(page?.id).toBe("security")
  })

  it("makes the secrets tab findable by what users actually call it", () => {
    // Almost nobody searches for "secrets" — they look for "api key" or
    // "password". Without the aliases the tab is effectively unreachable
    // from Quick Search.
    const item = settingsNavItems().find((entry) => entry.id === "secrets")
    expect(item?.aliases).toEqual(
      expect.arrayContaining(["api key", "credentials", "vault", "password"])
    )
  })

  it("keeps every search alias of the pages the consoles tab replaced", () => {
    // Companies, App development and Model routing aliases as they were on
    // main before the consoles consolidation.
    const replaced = [
      ...["company", "team", "organization", "org", "members", "invite"],
      ...["api keys", "apps", "publish", "developer"],
      ...["router", "ditto router", "endpoints", "inference"],
      ...["inference endpoints", "api endpoints", "cost savings", "savings"],
    ]
    const item = settingsNavItems().find((entry) => entry.id === "consoles")
    expect(item?.aliases).toEqual(expect.arrayContaining(replaced))
  })

  it("keeps the apps, consoles, and dev tabs", () => {
    const ids = settingsNavItems().map((item) => item.id)
    expect(ids).toContain("apps")
    expect(ids).toContain("consoles")
    expect(ids).toContain("storage")
    expect(ids).toContain("keyboard")
    expect(ids).toContain("dev")
  })

  it("keeps keyboard shortcuts on the General page under Personal", () => {
    expect(
      settingsNavItems().find((item) => item.id === "keyboard")?.section
    ).toBe("Personal")
    expect(settingsPageTitleForTab("keyboard")).toBe("General")
  })

  it("uses the supplied Voice Settings glyph only for the Voice destination", () => {
    const voiceItem = settingsNavItems().find((item) => item.id === "voice")
    const { container } = render(() => <>{voiceItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="voice-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "voice-settings-wave-sparkle"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
  })

  it("uses the graph icon for the Spaces destination", () => {
    const spacesItem = settingsNavItems().find((item) => item.id === "groups")
    const { container } = render(() => <>{spacesItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="graph"]')
    expect(icon).toHaveAttribute("width", "16")
    expect(icon).toHaveAttribute("height", "16")
    expect(icon).toHaveAttribute("aria-hidden", "true")
    expect(container.querySelector(".app-mark")).toBeNull()
  })

  it("uses the supplied Agents Settings glyph only for the Agents destination", () => {
    const agentsItem = settingsNavItems().find((item) => item.id === "agents")
    const { container } = render(() => <>{agentsItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="agents-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "agents-settings-sparkles"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(3)
  })

  it("uses the supplied Interface glyph only for Personalization", () => {
    const interfaceItem = settingsNavItems().find(
      (item) => item.id === "preferences"
    )
    const { container } = render(() => <>{interfaceItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="interface-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "interface-settings-server-controls"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(5)
  })

  it("uses the supplied Ditto Code glyph only for the Ditto Code destination", () => {
    const dittoCodeItem = settingsNavItems().find(
      (item) => item.id === "ditto-code"
    )
    const { container } = render(() => <>{dittoCodeItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="ditto-code-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "ditto-code-settings-code-bubble"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(3)
  })

  it("uses the paired transfer glyphs for Import and Export & Backup", () => {
    const importItem = settingsNavItems().find((item) => item.id === "import")
    const exportItem = settingsNavItems().find((item) => item.id === "passport")
    const { container } = render(() => (
      <>
        {importItem?.icon}
        {exportItem?.icon}
      </>
    ))

    const importIcon = container.querySelector(
      '[data-v2-icon="import-settings"]'
    )
    expect(importIcon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(importIcon).toHaveAttribute(
      "data-v2-provided-icon",
      "import-settings-bubble-download"
    )
    expect(importIcon).not.toHaveAttribute("data-hugeicon-icon")
    expect(importIcon?.querySelectorAll("path")).toHaveLength(3)

    const exportIcon = container.querySelector(
      '[data-v2-icon="export-backup-settings"]'
    )
    expect(exportIcon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(exportIcon).toHaveAttribute(
      "data-v2-provided-icon",
      "export-backup-settings-bubble-upload"
    )
    expect(exportIcon).not.toHaveAttribute("data-hugeicon-icon")
    expect(exportIcon?.querySelectorAll("path")).toHaveLength(3)
  })

  it("uses the supplied Archived glyph only for the Archived destination", () => {
    const archivedItem = settingsNavItems().find(
      (item) => item.id === "archived"
    )
    const { container } = render(() => <>{archivedItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="archived-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "archived-settings-stack"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(4)
  })

  it("uses the supplied Account glyph only for the Account destination", () => {
    const accountItem = settingsNavItems().find((item) => item.id === "general")
    const { container } = render(() => <>{accountItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="account-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "account-settings-badge-user"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(2)
  })

  it("uses the supplied Usage and MCP glyphs on their named destinations", () => {
    const usageItem = settingsNavItems().find((item) => item.id === "usage")
    const mcpItem = settingsNavItems().find((item) => item.id === "mcp")
    const { container } = render(() => (
      <>
        {usageItem?.icon}
        {mcpItem?.icon}
      </>
    ))

    const icon = container.querySelector('[data-v2-icon="usage-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "usage-settings-gauge"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(3)

    const mcpIcon = container.querySelector('[data-v2-icon="mcp-settings"]')
    expect(mcpIcon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(mcpIcon).toHaveAttribute(
      "data-v2-provided-icon",
      "mcp-settings-network-tool"
    )
    expect(mcpIcon).not.toHaveAttribute("data-hugeicon-icon")
    expect(mcpIcon?.querySelectorAll("path")).toHaveLength(6)
  })

  it("uses separate supplied glyphs for the consoles page and Dev", () => {
    const developerItem = settingsNavItems().find(
      (item) => item.id === "consoles"
    )
    const devItem = settingsNavItems().find((item) => item.id === "dev")
    const { container } = render(() => (
      <>
        {developerItem?.icon}
        {devItem?.icon}
      </>
    ))

    const developerIcon = container.querySelector(
      '[data-v2-icon="developer-settings"]'
    )
    expect(developerItem?.section).toBe("More")
    expect(settingsPageTitleForTab("consoles")).toBe("Developer")
    expect(developerIcon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(developerIcon).toHaveAttribute(
      "data-v2-provided-icon",
      "developer-settings-head-code"
    )
    expect(developerIcon).not.toHaveAttribute("data-hugeicon-icon")
    expect(developerIcon?.querySelectorAll("path")).toHaveLength(4)

    const devIcon = container.querySelector('[data-v2-icon="dev-settings"]')
    expect(devItem?.section).toBe("More")
    expect(settingsPageTitleForTab("dev")).toBe("Developer")
    expect(devIcon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(devIcon).toHaveAttribute(
      "data-v2-provided-icon",
      "dev-settings-microscope"
    )
    expect(devIcon).not.toHaveAttribute("data-hugeicon-icon")
    expect(devIcon?.querySelectorAll("path")).toHaveLength(5)
  })

  it("uses the supplied Danger Zone glyph only for Danger Zone", () => {
    const dangerItem = settingsNavItems().find((item) => item.id === "danger")
    const { container } = render(() => <>{dangerItem?.icon}</>)

    const icon = container.querySelector(
      '[data-v2-icon="danger-zone-settings"]'
    )
    expect(dangerItem?.section).toBe("Personal")
    // Delete account is a quiet tab of the Account page.
    expect(settingsPageTitleForTab("danger")).toBe("Account")
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "danger-zone-settings-containment"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(5)
  })

  it("hides the Dev tab in native apps", () => {
    mocks.isNative = true

    const ids = settingsNavItems().map((item) => item.id)

    expect(ids).not.toContain("dev")
    expect(ids).toContain("consoles")
  })
})

describe("Settings navigation (DITTO-2472)", () => {
  it("reaches every former Customize page through a page, but not Friends or Archive", () => {
    const items = visibleSettingsTabItems(() => true)
    // A page reaches its strip tabs and its quiet tabs.
    const reachable = items.flatMap((item) => [
      ...(item.tabs ?? []),
      ...(item.quietTabs ?? []),
    ])
    expect(reachable).toContain("consoles")
    expect(reachable).toContain("preferences")
    for (const tab of [
      "instructions",
      "agents",
      "groups",
      "models",
      "workflows",
      "ditto-code",
      "apps",
      "mcp",
    ]) {
      expect(reachable).toContain(tab)
    }
    expect(reachable).not.toContain("friends")
    expect(reachable).not.toContain("archived")
    expect(new Set(reachable).size).toBe(reachable.length)
    const ids = items.map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    // Each entry opens its page's first tab.
    for (const item of items) expect(item.id).toBe(item.tabs?.[0])
  })

  it("files the former Customize pages under the Ditto section and preserves feature gates", () => {
    const items = visibleSettingsTabItems(() => true)
    const section = (tab: SettingsSurfaceTab) =>
      items.find(
        (item) => item.tabs?.includes(tab) || item.quietTabs?.includes(tab)
      )?.section
    for (const tab of [
      "instructions",
      "groups",
      "models",
      "workflows",
      "ditto-code",
      "agents",
      "apps",
      "mcp",
      "ditto-mcp",
    ] as const)
      expect(section(tab), tab).toBe("Ditto")
    const gated = visibleSettingsTabItems(() => false).flatMap(
      (item) => item.tabs ?? []
    )
    expect(gated).toContain("mcp")
    expect(gated).toContain("apps")
    expect(gated).not.toContain("referrals")
  })
})

describe("settingsPages (DITTO-2597)", () => {
  const PAGES: [string, SettingsSection, SettingsSurfaceTab[]][] = [
    [
      "General",
      "Personal",
      ["preferences", "voice", "keyboard", "notifications"],
    ],
    ["Account", "Personal", ["general"]],
    ["Billing", "Personal", ["usage", "receipts", "referrals"]],
    ["Data controls", "Personal", ["passport", "import", "teleport"]],
    [
      "Privacy & security",
      "Personal",
      ["security", "approvals", "security-keys", "secrets", "storage"],
    ],
    ["Instructions & style", "Ditto", ["instructions"]],
    ["Skills", "Ditto", ["skills"]],
    ["Models", "Ditto", ["models", "ditto-code"]],
    ["On this computer", "Ditto", ["local-computer"]],
    ["Spaces & sharing", "Ditto", ["groups"]],
    ["Workflows", "Ditto", ["workflows"]],
    ["Email sequences", "Ditto", ["email-sequences"]],
    ["Connectors", "Ditto", ["apps", "ditto-mcp", "mcp"]],
    ["Developer", "More", ["consoles", "dev"]],
    ["Help & feedback", "More", ["feedback", "about"]],
  ]

  it("puts every Settings tab on exactly one page", () => {
    const pages = settingsPages()
    for (const tab of SETTINGS_TABS) {
      // A quiet tab belongs to its page without a place in the strip.
      const owners = pages.filter(
        (page) => page.tabs.includes(tab) || page.quietTabs?.includes(tab)
      )
      expect(
        owners.map((page) => page.label),
        tab
      ).toHaveLength(1)
    }
    // ...and no page lists a tab Settings does not serve.
    for (const tab of pages.flatMap((page) => [
      ...page.tabs,
      ...(page.quietTabs ?? []),
    ]))
      expect(SETTINGS_TABS, tab).toContain(tab)
  })

  it("keeps Delete account on the Account page without a strip tab", () => {
    const items = visibleSettingsTabItems(() => true)
    const account = items.find((item) => item.label === "Account")
    expect(account).toMatchObject({
      id: "general",
      tabs: ["general"],
      quietTabs: ["danger"],
    })
    expect(items.flatMap((item) => item.tabs ?? [])).not.toContain("danger")
  })

  it("keeps Agents on the Connectors page without a strip tab", () => {
    const items = visibleSettingsTabItems(() => true)
    expect(items.find((item) => item.label === "Connectors")).toMatchObject({
      id: "apps",
      tabs: ["apps", "ditto-mcp", "mcp"],
      quietTabs: ["agents"],
    })
    expect(items.flatMap((item) => item.tabs ?? [])).not.toContain("agents")
    // Only Account and Connectors carry quiet tabs.
    expect(
      items.filter((item) => item.quietTabs).map((item) => item.label)
    ).toEqual(["Account", "Connectors"])
  })

  it("lists the pages in order under Personal, Assistant and More", () => {
    const items = visibleSettingsTabItems(() => true)
    expect(items.map((item) => [item.label, item.section, item.tabs])).toEqual(
      PAGES
    )
    expect(items.map((item) => item.id)).toEqual(PAGES.map(([, , t]) => t[0]))
    expect(items.map((item) => item.pageTitle)).toEqual(
      PAGES.map(([label]) => label)
    )
    // Sections appear as contiguous runs in SETTINGS_SECTION_ORDER.
    const sections = items.map((item) => item.section)
    expect([...new Set(sections)]).toEqual([...SETTINGS_SECTION_ORDER])
    // The "Ditto" section id is headed "Assistant".
    expect(SETTINGS_SECTION_ORDER.map(settingsSectionLabel)).toEqual([
      "Personal",
      "Assistant",
      "More",
    ])
  })

  it("drops a gated tab from its page but keeps the page", () => {
    const on = (flags: Record<string, boolean>) =>
      visibleSettingsTabItems(featureOn(flags))
    const billing = (flags: Record<string, boolean>) =>
      on(flags).find((item) => item.label === "Billing")
    expect(billing({})?.tabs).toEqual(["usage", "receipts"])
    expect(billing({})?.id).toBe("usage")
    expect(billing({ referrals: true })?.tabs).toEqual([
      "usage",
      "receipts",
      "referrals",
    ])
  })

  it("opens Connectors on Apps with an empty feature map", () => {
    expect(
      visibleSettingsTabItems(featureOn({})).find(
        (item) => item.label === "Connectors"
      )
    ).toMatchObject({
      id: "apps",
      tabs: ["apps", "ditto-mcp", "mcp"],
      quietTabs: ["agents"],
    })
  })

  it("keeps Privacy & security in native apps and Developer without Dev", () => {
    mocks.isNative = true
    const items = visibleSettingsTabItems(() => false)
    expect(
      items.find((item) => item.label === "Privacy & security")?.tabs
    ).toEqual(["security", "approvals", "security-keys", "secrets", "storage"])
    // dev is web-only; the consoles link-out is not behind a flag any more.
    expect(items.find((item) => item.label === "Developer")?.tabs).toEqual([
      "consoles",
    ])
  })

  it("maps any tab to the entry of the page that holds it", () => {
    const items = visibleSettingsTabItems(() => true)
    expect(settingsPageIdForTab("keyboard", items)).toBe("preferences")
    expect(settingsPageIdForTab("preferences", items)).toBe("preferences")
    expect(settingsPageIdForTab("danger", items)).toBe("general")
    expect(settingsPageIdForTab("ditto-mcp", items)).toBe("apps")
    expect(settingsPageIdForTab("friends", items)).toBeUndefined()
    expect(settingsPageIdForTab("import", items)).toBe("passport")
    expect(settingsPageIdForTab("teleport", items)).toBe("passport")
    expect(settingsPageIdForTab("ditto-code", items)).toBe("models")
    expect(settingsPageIdForTab("workflows", items)).toBe("workflows")
    expect(settingsPageIdForTab("agents", items)).toBe("apps")
    const noFlags = visibleSettingsTabItems(featureOn({}))
    expect(settingsPageIdForTab("ditto-mcp", noFlags)).toBe("apps")
    expect(settingsPageIdForTab("agents", noFlags)).toBe("apps")
  })

  it("titles a page by its page label and names tabs by their own label", () => {
    expect(settingsPageTitleForTab("receipts")).toBe("Billing")
    expect(settingsPageTitleForTab("apps")).toBe("Connectors")
    expect(settingsPageTitleForTab("friends")).toBe("Friends")
    expect(settingsTabLabel("keyboard")).toBe("Keyboard")
    expect(settingsTabLabel("danger")).toBe("Merge or delete account")
    expect(settingsTabLabel("mcp")).toBe("Custom tools (MCP)")
    expect(settingsPageTitleForTab("agents")).toBe("Connectors")
  })
})
