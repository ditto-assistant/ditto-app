import { render } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  SETTINGS_SECTION_ORDER,
  settingsNavItems,
  settingsNavTitleForTab,
  type SettingsSection,
  visibleSettingsNavItems,
  visibleSettingsTabItems,
} from "./settingsNav"

const mocks = vi.hoisted(() => ({
  isNative: false,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

beforeEach(() => {
  mocks.isNative = false
})

describe("settingsNavTitleForTab", () => {
  it("keeps the account page title explicit", () => {
    expect(settingsNavTitleForTab("general")).toBe("Profile")
  })

  it("uses the settings item label for section page titles", () => {
    expect(settingsNavTitleForTab("preferences")).toBe("Appearance")
    expect(settingsNavTitleForTab("apps")).toBe("Connectors")
    expect(settingsNavTitleForTab("agents")).toBe("Agent integrations")
    expect(settingsNavTitleForTab("models")).toBe("Models")
    expect(settingsNavTitleForTab("usage")).toBe("Plans & usage")
    expect(settingsNavTitleForTab("friends")).toBe("Friends")
    expect(settingsNavTitleForTab("groups")).toBe("Spaces & sharing")
    expect(settingsNavTitleForTab("storage")).toBe("Private Storage")
    expect(settingsNavTitleForTab("mcp")).toBe("Third-party MCP servers")
    expect(settingsNavTitleForTab("ditto-mcp")).toBe("Use Ditto in other apps")
    expect(settingsNavTitleForTab("consoles")).toBe(
      "Admin & developer consoles"
    )
    expect(settingsNavTitleForTab("keyboard")).toBe("Keyboard Shortcuts")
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
  it.each([
    [{ apps: true, chat_connectors: false }, true],
    [{ apps: false, chat_connectors: true }, true],
    [{ apps: false, chat_connectors: false }, false],
  ] as const)(
    "shows Apps when either owning feature is enabled: %o",
    (features, expected) => {
      expect(
        visibleSettingsNavItems(featureOn(features)).some(
          (item) => item.id === "apps"
        )
      ).toBe(expected)
    }
  )

  it("shows Notifications only when its feature is enabled", () => {
    expect(
      visibleSettingsNavItems(featureOn({ apps: true })).some(
        (item) => item.id === "notifications"
      )
    ).toBe(false)
    expect(
      visibleSettingsNavItems(featureOn({ notifications: true })).some(
        (item) => item.id === "notifications"
      )
    ).toBe(true)
  })

  it("shows Referrals only when its feature is enabled", () => {
    const has = (features: Record<string, boolean>): boolean =>
      visibleSettingsNavItems(featureOn(features)).some(
        (item) => item.id === "referrals"
      )
    expect(has({})).toBe(false)
    expect(has({ referrals: true })).toBe(true)
    expect(
      visibleSettingsTabItems(featureOn({ referrals: true }))
        .map((item) => item.id)
        .includes("referrals")
    ).toBe(true)
  })

  it("keeps core memory settings available while other flags are unresolved", () => {
    // Fail-closed is now the CALLER's contract: whoever builds the predicate
    // decides what "unresolved" means. `useFeature` returns false while the
    // query is pending, and that behaviour is covered in
    // useFeatures.reactivity.test.tsx against a real query client. Here the
    // nav's own obligation is asserted: given a predicate that reports nothing
    // on, gated destinations are hidden. Core memory settings remain available
    // because they do not depend on the dedicated-graphs feature.
    const ids = visibleSettingsNavItems(() => false).map((item) => item.id)

    expect(ids).not.toContain("apps")
    expect(ids).not.toContain("consoles")
    expect(ids).toContain("groups")
    expect(ids).not.toContain("notifications")
    expect(ids).not.toContain("referrals")
    expect(ids).toContain("preferences")
  })

  it.each([
    [{}, false],
    [{ companies: true }, true],
    [{ apps: true }, true],
    [{ notifications: true }, false],
  ] as const)(
    "shows the consoles page when either replaced page's flag is on: %o",
    (features, expected) => {
      expect(
        visibleSettingsNavItems(featureOn(features)).some(
          (item) => item.id === "consoles"
        )
      ).toBe(expected)
    }
  )

  it("keeps the environment-gated Dev destination out of native apps", () => {
    mocks.isNative = true

    expect(
      visibleSettingsNavItems(featureOn({})).map((item) => item.id)
    ).not.toContain("dev")
  })
})

describe("settingsNavItems", () => {
  it("uses the seven-section information architecture without dropping a tab", () => {
    const expected: Record<SettingsSection, string[]> = {
      Account: ["general", "friends", "usage", "receipts", "referrals"],
      Preferences: ["preferences", "keyboard", "notifications", "voice"],
      Ditto: [
        "instructions",
        "groups",
        "agents",
        "workflows",
        "ditto-code",
        "models",
      ],
      // Use Ditto in other apps comes before the third-party servers page
      // (DITTO-2651).
      Connections: ["apps", "ditto-mcp", "mcp"],
      "Data & Privacy": [
        "archived",
        "storage",
        "secrets",
        "import",
        "passport",
        "danger",
      ],
      Advanced: ["consoles", "dev"],
      Support: ["feedback", "about"],
    }
    const items = settingsNavItems()
    const actual = Object.fromEntries(
      SETTINGS_SECTION_ORDER.map((section) => [
        section,
        items.filter((item) => item.section === section).map((item) => item.id),
      ])
    )

    expect(SETTINGS_SECTION_ORDER).toEqual([
      "Account",
      "Preferences",
      "Ditto",
      "Connections",
      "Data & Privacy",
      "Advanced",
      "Support",
    ])
    expect(actual).toEqual(expected)
    // Teleport is a section of Ditto Code, not a tab (DITTO-2124).
    expect(items.map((item) => item.id)).toHaveLength(28)
    expect(new Set(items.map((item) => item.id))).toHaveProperty("size", 28)
  })

  it("uses implementation-shaped labels without changing destination context", () => {
    const items = settingsNavItems()

    expect(items.find((item) => item.id === "preferences")).toMatchObject({
      label: "Appearance",
      pageTitle: "Appearance",
    })
    expect(items.find((item) => item.id === "storage")).toMatchObject({
      label: "Private storage",
      pageTitle: "Private Storage",
    })
    expect(items.find((item) => item.id === "mcp")).toMatchObject({
      label: "Third-party MCP servers",
      pageTitle: "Third-party MCP servers",
      section: "Connections",
    })
    expect(items.find((item) => item.id === "ditto-mcp")).toMatchObject({
      label: "Use Ditto in other apps",
      pageTitle: "Use Ditto in other apps",
      section: "Connections",
    })
    expect(items.find((item) => item.id === "consoles")).toMatchObject({
      label: "Admin & developer",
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

  it("registers the secrets tab under Data & Privacy", () => {
    const item = settingsNavItems().find((entry) => entry.id === "secrets")
    expect(item).toBeDefined()
    expect(item?.label).toBe("Secrets")
    expect(item?.section).toBe("Data & Privacy")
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

  it("keeps keyboard shortcuts with Preferences", () => {
    expect(
      settingsNavItems().find((item) => item.id === "keyboard")?.section
    ).toBe("Preferences")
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
    expect(developerItem?.section).toBe("Advanced")
    expect(developerIcon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(developerIcon).toHaveAttribute(
      "data-v2-provided-icon",
      "developer-settings-head-code"
    )
    expect(developerIcon).not.toHaveAttribute("data-hugeicon-icon")
    expect(developerIcon?.querySelectorAll("path")).toHaveLength(4)

    const devIcon = container.querySelector('[data-v2-icon="dev-settings"]')
    expect(devItem?.section).toBe("Advanced")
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
    expect(dangerItem?.section).toBe("Data & Privacy")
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
  it("includes every former Customize page, but not Friends or Archive", () => {
    const ids = visibleSettingsTabItems(() => true).map((item) => item.id)
    expect(ids).toContain("consoles")
    expect(ids).toContain("preferences")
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
      expect(ids).toContain(tab)
    }
    expect(ids).not.toContain("friends")
    expect(ids).not.toContain("archived")
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("files the former Customize pages under the Ditto and Connections sections and preserves feature gates", () => {
    const section = (id: string) =>
      visibleSettingsTabItems(() => true).find((item) => item.id === id)
        ?.section
    for (const id of [
      "instructions",
      "groups",
      "models",
      "workflows",
      "ditto-code",
      "agents",
    ])
      expect(section(id), id).toBe("Ditto")
    for (const id of ["apps", "mcp"])
      expect(section(id), id).toBe("Connections")
    const gated = visibleSettingsTabItems(() => false).map((item) => item.id)
    expect(gated).toContain("mcp")
    expect(gated).not.toContain("apps")
  })
})
