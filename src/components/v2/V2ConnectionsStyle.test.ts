import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const connectionsTab = readFileSync(
  resolve("src/components/modals/Settings/ConnectionsTabContent.tsx"),
  "utf8"
)
const connectionDialog = readFileSync(
  resolve("src/components/modals/Settings/ConnectionAppDialog.tsx"),
  "utf8"
)
const sendMessage = readFileSync(
  resolve("src/components/SendMessage.tsx"),
  "utf8"
)

describe("Settings → Connections app rows", () => {
  it("makes the whole row open the app while Sync stays its own target", () => {
    // A real overlay element, not a ::after on the name. Generated content is
    // returned by elementFromPoint but does not receive the click, so a
    // stretched link left every part of the row except the name text dead.
    expect(styles).toMatch(
      /\.v2-connection-row-open \{[\s\S]*?position: absolute;[\s\S]*?z-index: 1;[\s\S]*?inset: 0;/
    )
    expect(styles).not.toContain(".v2-connection-row-open::after")
    expect(connectionsTab).toContain(
      'class="v2-settings-row v2-connection-row"'
    )
    expect(connectionsTab).toContain('class="v2-connection-row-open"')
    expect(connectionsTab).toContain('aria-label={t(msg("Open {{name}}")')
    // Only Sync is lifted above the overlay. Lifting the whole action cluster
    // would turn the status pill and chevron into dead spots.
    expect(connectionsTab).toContain('class="v2-settings-row-action"')
    expect(connectionsTab).not.toContain(
      'class="v2-settings-row-action relative z-10"'
    )
    expect(connectionsTab).toMatch(
      /variant="outline"\s*\n\s*class="relative z-10"/
    )
  })

  it("keeps the row compact on a phone instead of a stacked block", () => {
    // The generic mobile rules stretch every settings action to full width,
    // which made Sync a full-width CTA and pushed the status pill off-screen.
    expect(styles).toMatch(
      /\.v2-connection-row > \.v2-settings-row-action \{[\s\S]*?width: auto;/
    )
    expect(styles).toMatch(
      /\.v2-connection-row > \.v2-settings-row-action > button \{\s*width: auto;/
    )
  })

  it("keeps the row hoverable and focus-visible", () => {
    expect(styles).toMatch(
      /\.v2-connection-row:hover,\s*\.v2-connection-row:focus-within \{[\s\S]*?background: color-mix\(/
    )
    expect(styles).toMatch(
      /\.v2-connection-row-open:focus-visible \{\s*outline: 2px solid/
    )
  })

  it("offers Sync from the row without opening the app dialog", () => {
    expect(connectionsTab).toContain('aria-label={t(msg("Sync {{name}}")')
    expect(connectionsTab).toMatch(
      /onClick=\{\(\) => props\.onSync\(conn\(\)\)/
    )
  })
})

describe("Connections app dialog", () => {
  it("splits each app into connect-and-sync and the in-app /ditto bot", () => {
    expect(connectionDialog).toContain("<T>Connect and sync</T>")
    expect(connectionDialog).toContain("/ditto in {app().name}")
    // The bot half is the chat app's own panel, not a second connector card.
    expect(connectionDialog).toContain("<SlackBotPanel />")
    expect(connectionDialog).toContain("<DiscordBotPanel />")
  })

  it("states one status for an app across both halves", () => {
    expect(connectionDialog).toContain("<T>Needs attention</T>")
    expect(connectionDialog).toContain("<T>Not connected</T>")
    expect(connectionsTab).toContain("connected: !!connection || installs > 0")
  })
})

describe("Composer search button", () => {
  it("reads as toggled on inside Search", () => {
    expect(sendMessage).toContain("data-active={isSearchContext()}")
    expect(sendMessage).toContain("aria-pressed={isSearchContext()}")
    expect(styles).toMatch(
      /\.v2-composer-search-slot button\[data-active="true"\] \{\s*color: var\(--v2-ink\);/
    )
  })
})
