import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const shell = readFileSync(
  resolve("src/components/modals/Settings/SettingsAppShell.tsx"),
  "utf8"
)
const appsTab = readFileSync(
  resolve("src/components/modals/Settings/AppsTabContent.tsx"),
  "utf8"
)
const appRows = readFileSync(
  resolve("src/components/modals/Settings/SettingsAppShell.tsx"),
  "utf8"
)
const appCatalog = readFileSync(
  resolve("src/components/apps/AppCatalog.tsx"),
  "utf8"
)
const chatDialog = readFileSync(
  resolve("src/components/modals/Settings/ChatAppDialog.tsx"),
  "utf8"
)
const googlePanel = readFileSync(
  resolve("src/components/modals/Settings/GoogleWorkspacePanel.tsx"),
  "utf8"
)
const settingsNav = readFileSync(
  resolve("src/components/modals/Settings/settingsNav.tsx"),
  "utf8"
)
const homeScreen = readFileSync(resolve("src/hooks/useHomeScreen.ts"), "utf8")
const sendMessage = readFileSync(
  resolve("src/components/SendMessage.tsx"),
  "utf8"
)
const connectorLogo = readFileSync(
  resolve("src/components/connectors/ConnectorLogo.tsx"),
  "utf8"
)
const switchControl = readFileSync(
  resolve("src/components/ui/switch.tsx"),
  "utf8"
)
const codeModeSurface = readFileSync(
  resolve("src/components/automations/CodeModeDocsSurface.tsx"),
  "utf8"
)

describe("Settings → Apps rows", () => {
  it("makes the whole row open the app while an inline action stays its own target", () => {
    // A real overlay element, not a ::after on the name. Generated content is
    // returned by elementFromPoint but does not receive the click, so a
    // stretched link left every part of the row except the name text dead.
    expect(styles).toMatch(
      /\.v2-settings-row-open \{[\s\S]*?position: absolute;[\s\S]*?z-index: 1;[\s\S]*?inset: 0;/
    )
    expect(styles).not.toContain(".v2-settings-row-open::after")
    expect(shell).toContain("<V2SettingsActionRow")
    expect(shell).toMatch(
      /ariaLabel=\{\s*props\.ariaLabel \?\? t\(msg\("Open \{\{name\}\}"\), \{ name: props\.name \}\)/
    )
    // Only the inline action is lifted above the overlay. Lifting the whole
    // cluster would turn the status pill and chevron into dead spots.
    expect(shell).toContain("action={props.action}")
    expect(appRows).toContain("<V2SettingsActionRow")
    expect(appRows).toContain("action={props.action}")
    expect(appRows).toContain('ariaHaspopup={props.ariaHaspopup ?? "dialog"}')
  })

  it("keeps the row compact on a phone instead of a stacked block", () => {
    // The generic mobile rules stretch every settings action to full width,
    // which made Sync a full-width CTA and pushed the status pill off-screen.
    expect(styles).toMatch(
      /\.v2-settings-action-row > \.v2-settings-row-meta > \.v2-settings-row-action \{[\s\S]*?width: auto;/
    )
    expect(styles).toMatch(
      /\.v2-settings-action-row[\s\S]*?> \.v2-settings-row-meta[\s\S]*?> \.v2-settings-row-action[\s\S]*?> :is\(button, a, \[data-slot="select-trigger"\]\) \{\s*width: auto;/
    )
    expect(styles).toContain('.v2-settings-action-row[data-has-icon="true"]')
  })

  it("keeps the row hoverable and focus-visible", () => {
    expect(styles).toMatch(
      /\.v2-settings-action-row:hover,\s*\.v2-settings-action-row:focus-within \{[\s\S]*?background: color-mix\(/
    )
    expect(styles).toMatch(
      /\.v2-settings-row-open:focus-visible \{\s*outline: 2px solid/
    )
  })

  it("gives every app the same four-state status vocabulary", () => {
    expect(shell).toContain("<T>Needs attention</T>")
    expect(shell).toContain("<T>Not connected</T>")
    expect(shell).toContain("<T>Connected</T>")
    expect(shell).toContain("<T>Coming soon</T>")
  })

  it("keeps connected status pills visibly green", () => {
    expect(shell).toMatch(
      /case "connected":\s*return "var\(--v2-positive, var\(--status-positive\)\)"/
    )
    expect(shell).toContain("color: foreground()")
    expect(shell).toContain(
      '"border-color": `color-mix(in oklch, ${foreground()} 30%, transparent)`'
    )
    expect(shell).toContain('props.compact\n          ? "transparent"')
    expect(shell).toContain(
      "`color-mix(in oklch, ${foreground()} 8%, var(--v2-surface, var(--card)))`"
    )
    expect(shell).toContain(
      '<CheckCircle2 class="h-3 w-3" aria-hidden="true" />'
    )
    expect(shell).toContain("<T>Connected</T>")
  })

  it("keeps chat history automatic instead of exposing manual sync", () => {
    expect(appsTab).not.toContain('aria-label={t(msg("Sync {{name}}")')
    expect(appsTab).not.toContain("chat.handleSync")
    expect(appsTab).not.toContain("conn.lastSyncedAt")
    expect(chatDialog).toContain("<T>Last update check</T>")
    expect(chatDialog).toContain("<T>Last import with messages</T>")
    expect(chatDialog).toContain("<T>Catching up</T>")
    expect(chatDialog).toContain('aria-live="polite"')
  })
})

describe("Apps tab consolidation", () => {
  it("lists chat apps first, then GitHub and Google Workspace", () => {
    const chatIndex = appsTab.indexOf("chat.apps()")
    const githubIndex = appsTab.indexOf('name: "GitHub"', chatIndex)
    const googleIndex = appsTab.indexOf(
      'name: t(msg("Google Workspace (legacy)"))',
      chatIndex
    )
    expect(chatIndex).toBeGreaterThan(-1)
    expect(chatIndex).toBeLessThan(githubIndex)
    expect(githubIndex).toBeLessThan(googleIndex)
  })

  it("keeps chat apps behind their own flag inside the shared tab", () => {
    expect(appsTab).toContain("useFeature(FLAG_CHAT_CONNECTORS)")
    expect(appsTab).toMatch(
      /const apps: NativeCatalogApp\[\] = chatAppsEnabled\(\)\s*\? chat\.apps\(\)\.map/
    )
    expect(appsTab).toContain("if (chatAppsEnabled()) chat.retryLists()")
  })

  it("renders app invitations as flat settings rows without changing acceptance", () => {
    const invitations = appsTab.slice(
      appsTab.indexOf("const MyInvites"),
      appsTab.indexOf("// ===== discover")
    )

    expect(invitations).toContain("<V2SettingsRow")
    expect(invitations).not.toContain("<Card")
    expect(invitations).not.toContain("<CardContent")
    // Rows are retained + keyed rather than re-derived per render, so a
    // background refresh cannot blank or remount the list (#2628).
    expect(invitations).toContain("useRetainedQueryData(invites)")
    expect(invitations).toContain("reconcile(invitesData()?.invites ?? [], {")
    expect(invitations).toContain("disabled={accept.isPending}")
    expect(invitations).toContain("accept.mutate(inv.token)")
  })

  it("drops the separate Connections tab and redirects its deep links", () => {
    expect(settingsNav).not.toContain('id: "connections"')
    expect(settingsNav).toContain('"telegram"')
    expect(homeScreen).toMatch(/case "connections":\s*\n\s*return "apps"/)
  })

  it("splits a chat app into automatic history and the in-app /ditto bot", () => {
    expect(chatDialog).toContain("<T>Chat history</T>")
    expect(chatDialog).toContain("/ditto in {app().name}")
    // The bot half is the chat app's own panel, not a second connector card.
    expect(chatDialog).toContain("<SlackBotPanel />")
    expect(chatDialog).toContain("<DiscordBotPanel />")
  })

  it("shows the real connector form without an extra Connect gate", () => {
    expect(chatDialog).not.toContain("formOpen")
    expect(chatDialog).not.toContain("onToggleForm")
    expect(chatDialog).toContain("<ConnectForm")
  })

  it("gives GitHub its own brand mark, framed like the chat apps", () => {
    // V2AppIcons maps `Github` to a generic "graph" glyph, so the row showed a
    // swirl instead of the Octocat.
    expect(connectorLogo).toContain("github: githubSvg")
    expect(appsTab).toContain('logoKey="github" provider="github"')
  })

  it("keeps Code Mode on the Code Mode tab, not stapled to Apps", () => {
    expect(appsTab).not.toContain("CodeModeSection")
    expect(codeModeSurface).toContain("CodeModeToggle")
    expect(codeModeSurface).toContain("useCodeModePreference")
  })

  it("keeps Google accounts and services as two sections of one app", () => {
    expect(googlePanel).toContain("<T>Accounts</T>")
    expect(googlePanel).toContain("<T>Services</T>")
    expect(googlePanel).toContain("SettingsAppSection")
  })

  it("uses the shared connections catalog for native and Composio apps", () => {
    expect(appsTab).not.toContain("<T>More apps</T>")
    expect(appsTab).toContain("<AppCatalog")
    expect(appsTab).toContain("connectionDirectory")
    expect(appsTab).toContain("nativeApps={nativeApps()}")
    expect(appCatalog).toContain("<SettingsAppRow")
    expect(appCatalog).toContain("<T>App catalog</T>")
  })

  it("labels the older Google Workspace connection as legacy", () => {
    expect(appsTab).toContain('msg("Google Workspace (legacy)")')
    expect(appsTab).toContain("Manage the older Google connection")
    expect(appsTab).toContain("New Google services connect")
  })

  it("hides the legacy Google row for accounts that never used it", () => {
    // A "Not connected" row for a deprecated integration is a dead end: it can
    // only be opened, read, and closed again.
    expect(appsTab).toMatch(
      /if \(googleAccounts\(\)\.length > 0 \|\| googleStatus\.isError\)\s+apps\.push\(/
    )
  })

  it("offers Google as one bundle above the legacy row", () => {
    const bundleIndex = appsTab.indexOf("GOOGLE_WORKSPACE_APP_ID")
    const legacyIndex = appsTab.indexOf('msg("Google Workspace (legacy)")')
    expect(bundleIndex).toBeGreaterThan(-1)
    expect(bundleIndex).toBeLessThan(legacyIndex)
    expect(appsTab).toContain("<GoogleWorkspaceBundleDialog")
    expect(appsTab).toContain("useGoogleWorkspaceBundle()")
  })
})

describe("Switch contrast", () => {
  it("styles the off state as base classes, not data-[unchecked] variants", () => {
    // Kobalte only stamps `data-checked`, so every `data-[unchecked]:` variant
    // silently never matched and the track rendered transparent — invisible
    // against the panel behind it.
    // The prose comment names the trap, so match utilities, not the mention.
    expect(switchControl).not.toMatch(
      /data-\[unchecked\]:(bg|border|translate)/
    )
    expect(switchControl).toContain("border-border bg-muted")
    expect(switchControl).toContain("bg-foreground")
    expect(switchControl).toContain("data-[checked]:bg-primary")
  })
})

describe("Composer temporary-chat button", () => {
  it("reads as toggled on inside Temporary Chats", () => {
    expect(sendMessage).toContain("data-active={isTemporaryContext()}")
    expect(sendMessage).toContain("aria-pressed={isTemporaryContext()}")
    // Toggled on = a filled pill, so "you are here; press to leave" reads at
    // a glance rather than as a slightly darker glyph.
    expect(styles).toMatch(
      /\.v2-composer-temporary-slot button\[data-active="true"\] \{\s*background: var\(--v2-ink\) !important;\s*color: var\(--v2-surface, var\(--v2-bg\)\) !important;/
    )
  })
})
