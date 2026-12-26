import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const shellSource = readFileSync(
  resolve("src/components/shell/Shell.tsx"),
  "utf8"
)
const mobileMenuSource = readFileSync(
  resolve("src/components/shell/MobileAppMenu.tsx"),
  "utf8"
)
const studioSidebarSource = readFileSync(
  resolve("src/components/shell/StudioSidebar.tsx"),
  "utf8"
)
const studioStyles = readFileSync(
  resolve("src/components/shell/StudioShell.css"),
  "utf8"
)
const finalDesktopStylesStart = styles.indexOf(
  "@media (min-width: 1024px) {\n  /* Desktop uses one quiet split-pane canvas. */"
)
const finalDesktopStylesEnd = styles.indexOf(
  "/* File rows gained a sibling overflow menu",
  finalDesktopStylesStart
)
const finalDesktopStyles = styles.slice(
  finalDesktopStylesStart,
  finalDesktopStylesEnd
)

const responsiveSources = [
  "src/components/SubjectSurface.tsx",
  "src/components/modals/Settings/PreferencesTabContent.tsx",
  "src/components/shell/CreateSheet.tsx",
  "src/components/files/FileDirectoryControls.tsx",
  "src/components/files/FilesSurface.tsx",
  "src/components/shell/FriendsSurface.tsx",
  "src/components/shell/Shell.tsx",
].map((path) => readFileSync(resolve(path), "utf8"))

describe("V2 desktop sidebar style contract", () => {
  it("keeps primary destinations visible above contacts in a three-column grid", () => {
    expect(styles).not.toContain(".mobile-app-menu__actions")
    expect(styles).toMatch(
      /\.mobile-primary-navigation \{[\s\S]*?grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/
    )
    expect(styles).not.toContain(".mobile-app-menu__footer .create-control")
    const pinned = styles.match(/\.mobile-app-menu__navigation \{([^}]+)\}/)![1]
    expect(pinned).toContain("flex: none")
    expect(pinned).not.toMatch(/position: (fixed|absolute)/)
    expect(styles).toMatch(
      /\.mobile-app-menu__body \{[^}]*min-height: 0;[^}]*flex: 1;[^}]*overflow: hidden;/
    )
    expect(styles).toMatch(
      /\.mobile-primary-navigation \.tab-button \{[^}]*min-height: 56px;/
    )
    expect(styles).toMatch(
      /\.mobile-app-menu__header,\s*\.mobile-app-menu__footer \{[^}]*var\(--app-canvas\)/
    )
    expect(mobileMenuSource).not.toContain("WorkspaceStrip")
    expect(styles).not.toContain(".mobile-app-menu__spaces")
  })

  it("uses one 1024px desktop boundary across the V2 shell", () => {
    expect(styles).toContain("@media (min-width: 1024px)")
    expect(styles).toContain("@media (max-width: 1023px)")
    expect(styles).not.toContain("@media (min-width: 960px)")
    expect(styles).not.toContain("@media (max-width: 959px)")
    for (const source of responsiveSources) {
      expect(source).toContain("DESKTOP_MEDIA_QUERY")
      expect(source).not.toContain("(min-width: 960px)")
    }
  })

  it("uses flat theme surfaces instead of decorative gradients", () => {
    expect(finalDesktopStyles).toContain("background: var(--app-canvas)")
    expect(finalDesktopStyles).toContain("background: var(--app-surface)")
    expect(finalDesktopStyles).toContain("background-image: none")
    expect(finalDesktopStyles).toContain("box-shadow: none !important")
    expect(finalDesktopStyles).toContain("backdrop-filter: none")
    expect(finalDesktopStyles).not.toContain("linear-gradient(")
    expect(finalDesktopStyles).not.toContain("radial-gradient(")
  })

  it("keeps the desktop rail and locally bounded mobile navigation without legacy rail states", () => {
    expect(shellSource).toContain("<DesktopSidebarBoundary")
    expect(shellSource).toContain("function DesktopSidebarBoundary(props:")
    expect(shellSource).toMatch(
      /<MobileAppMenu\s+(?:\w+=\{props\.\w+\}\s+)*onClose=\{props\.onClose\}\s*\/>/
    )
    expect(shellSource).toMatch(
      /<StudioSidebar\s+collapsed=\{props\.collapsed\}\s+rail=\{props\.rail\}\s+onToggle=\{props\.onToggle\}\s*\/>/
    )
    expect(mobileMenuSource).toMatch(
      /<StudioSidebar\s+mobile\s+(?:\w+=\{props\.\w+\}\s+)*onToggle=\{props\.onClose\}\s+onNavigate=\{navigate\}\s*\/>/
    )
    expect(studioSidebarSource).toContain("<Loading")
    expect(shellSource).not.toContain("GlobalRail")
    expect(shellSource).not.toContain("has-desktop-global-rail")
    expect(shellSource).not.toContain("shouldShowMasterSidebar")
    expect(finalDesktopStyles).not.toContain("has-desktop-global-rail")
    expect(styles).toContain(".desktop-global-rail")
  })

  it("folds the desktop sidebar to an icon rail track and keeps the destinations in the launcher", () => {
    // DITTO-1753 moved the destinations into the launcher in the panel
    // header. Folded, the pane is an icon rail (StudioRail) that carries the
    // launcher, Search, New chat and the agents; the top bar keeps only the
    // toggle.
    expect(studioSidebarSource).not.toContain("PRIMARY_DESTINATIONS")
    expect(studioSidebarSource).not.toContain("studio-primary-nav")
    expect(studioSidebarSource).toContain('"studio-sidebar is-paned"')
    expect(studioSidebarSource).toContain("<Launcher")
    expect(studioSidebarSource).toContain("<StudioRail")
    expect(shellSource).not.toContain("<Launcher")
    expect(studioStyles).toMatch(/--app-desktop-rail-width: 0px;/)
    expect(studioStyles).toMatch(/--app-desktop-icon-rail-width: 60px;/)
    expect(studioStyles).toMatch(
      /\.is-desktop-rail-only\.is-desktop-icon-rail \{\s*grid-template-columns: var\(--app-desktop-icon-rail-width\) minmax\(0, 1fr\);/
    )
    expect(studioStyles).not.toContain(".v2-studio-rail")
    expect(studioStyles).not.toContain(".is-railed")
    expect(studioStyles).toMatch(
      /\.studio-sidebar\.is-paned \{[^}]*display: flex;[^}]*flex-direction: column;/
    )
  })
})
