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
    // The name button stretches over the row via ::after; the action cluster is
    // lifted above it so Sync is clickable without nesting a button in a button.
    expect(styles).toMatch(
      /\.v2-connection-row-open::after \{[\s\S]*?content: "";[\s\S]*?position: absolute;[\s\S]*?inset: 0;/
    )
    expect(connectionsTab).toContain(
      'class="v2-settings-row v2-connection-row"'
    )
    expect(connectionsTab).toContain('class="v2-connection-row-open')
    expect(connectionsTab).toContain(
      'class="v2-settings-row-action relative z-10"'
    )
  })

  it("keeps the row hoverable and focus-visible", () => {
    expect(styles).toMatch(
      /\.v2-connection-row:hover,\s*\.v2-connection-row:focus-within \{[\s\S]*?background: color-mix\(/
    )
    expect(styles).toContain(
      ".v2-connection-row:focus-within .v2-connection-row-open::after"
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
