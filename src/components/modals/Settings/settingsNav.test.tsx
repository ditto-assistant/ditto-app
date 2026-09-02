import { render } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  settingsNavFlagsFor,
  settingsNavItems,
  settingsNavTitleForTab,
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
    expect(settingsNavTitleForTab("general")).toBe("Account Controls")
  })

  it("uses the settings item label for section page titles", () => {
    expect(settingsNavTitleForTab("apps")).toBe("Apps")
    expect(settingsNavTitleForTab("agents")).toBe("Agents")
    expect(settingsNavTitleForTab("models")).toBe("Models")
    expect(settingsNavTitleForTab("usage")).toBe("Usage")
    expect(settingsNavTitleForTab("friends")).toBe("Friends")
    expect(settingsNavTitleForTab("groups")).toBe("Dittos")
    expect(settingsNavTitleForTab("storage")).toBe("Private Storage")
    expect(settingsNavTitleForTab("keyboard")).toBe("Keyboard Shortcuts")
  })
})

describe("settingsNavItems", () => {
  it("does not include the removed app-store tab", () => {
    // Cast to string: "app-store" is no longer a member of SettingsSurfaceTab,
    // so the comparison is intentional at runtime even though the type is gone.
    const ids = settingsNavItems().map((item) => item.id as string)
    expect(ids).not.toContain("app-store")
    expect(settingsNavItems().some((item) => item.label === "App Store")).toBe(
      false
    )
  })

  it("registers the secrets tab under Connections", () => {
    const item = settingsNavItems().find((entry) => entry.id === "secrets")
    expect(item).toBeDefined()
    expect(item?.label).toBe("Secrets")
    expect(item?.section).toBe("Connections")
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

  it("keeps the apps, developer, and dev tabs", () => {
    const ids = settingsNavItems().map((item) => item.id)
    expect(ids).toContain("apps")
    expect(ids).toContain("developer")
    expect(ids).toContain("storage")
    expect(ids).toContain("keyboard")
    expect(ids).toContain("dev")
  })

  it("keeps keyboard shortcuts with account preferences", () => {
    expect(
      settingsNavItems().find((item) => item.id === "keyboard")?.section
    ).toBe("Account")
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

  it("uses the supplied Memory Settings glyph only for the Memory destination", () => {
    const memoryItem = settingsNavItems().find((item) => item.id === "memory")
    const { container } = render(() => <>{memoryItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="memory-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "memory-settings-brain-circuit"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
  })

  it("uses the owned Ditto smile for the Dittos destination", () => {
    const dittosItem = settingsNavItems().find((item) => item.id === "groups")
    const { container } = render(() => <>{dittosItem?.icon}</>)

    const smile = container.querySelector(
      "svg.ditto-glyph.ditto-smiley.v2-settings-ditto-smile"
    )
    expect(smile).toHaveAttribute("width", "16")
    expect(smile).toHaveAttribute("height", "16")
    expect(smile).toHaveAttribute("aria-hidden", "true")
    expect(smile).not.toHaveAttribute("data-v2-icon")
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

  it("uses the supplied Interface glyph only for the Interface destination", () => {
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

  it("uses the supplied Companies glyph only for the Companies destination", () => {
    const companiesItem = settingsNavItems().find(
      (item) => item.id === "companies"
    )
    const { container } = render(() => <>{companiesItem?.icon}</>)

    const icon = container.querySelector('[data-v2-icon="companies-settings"]')
    expect(icon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(icon).toHaveAttribute(
      "data-v2-provided-icon",
      "companies-settings-building"
    )
    expect(icon).not.toHaveAttribute("data-hugeicon-icon")
    expect(icon?.querySelectorAll("path")).toHaveLength(5)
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

  it("uses separate supplied glyphs for Developer and Dev", () => {
    const developerItem = settingsNavItems().find(
      (item) => item.id === "developer"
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
    expect(developerItem?.section).toBe("Connections")
    expect(developerIcon).toHaveAttribute("data-v2-icon-source", "provided")
    expect(developerIcon).toHaveAttribute(
      "data-v2-provided-icon",
      "developer-settings-head-code"
    )
    expect(developerIcon).not.toHaveAttribute("data-hugeicon-icon")
    expect(developerIcon?.querySelectorAll("path")).toHaveLength(4)

    const devIcon = container.querySelector('[data-v2-icon="dev-settings"]')
    expect(devItem?.section).toBe("Software Update")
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
    expect(dangerItem?.section).toBe("Danger Zone")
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
    expect(ids).toContain("developer")
  })
})

describe("settingsNavFlagsFor", () => {
  it("gates the secrets tab so it cannot ship ahead of the backend", () => {
    // The vault UI calls /api/v5/secrets/*. Ungated, the tab would appear the
    // moment a build reaches an environment, including one whose backend does
    // not have those routes yet.
    expect(settingsNavFlagsFor("secrets")).toEqual(["secrets"])
  })

  it("leaves ungated tabs ungated", () => {
    expect(settingsNavFlagsFor("general")).toEqual([])
    expect(settingsNavFlagsFor("memory")).toEqual([])
  })

  it("keeps apps reachable through either of its two flags", () => {
    // Apps absorbed the old Connections tab; gating on `apps` alone would
    // strand a chat-connectors user with no route to their connections.
    expect(settingsNavFlagsFor("apps")).toEqual(["apps", "chat_connectors"])
  })

  it("is the single source both surfaces read", () => {
    // The Settings panel and the V2 sidebar kept separate copies of this
    // mapping and drifted: the sidebar's omitted `notifications`, so that tab
    // showed in the V2 sidebar for accounts whose flag was off.
    expect(settingsNavFlagsFor("notifications")).toEqual(["notifications"])
  })
})
