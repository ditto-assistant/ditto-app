import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const shellSource = readFileSync(
  resolve("src/components/v2/V2Shell.tsx"),
  "utf8"
)
const mobileMenuSource = readFileSync(
  resolve("src/components/v2/V2MobileAppMenu.tsx"),
  "utf8"
)
const studioSidebarSource = readFileSync(
  resolve("src/components/v2/V2StudioSidebar.tsx"),
  "utf8"
)
const studioStyles = readFileSync(
  resolve("src/components/v2/V2StudioShell.css"),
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
  "src/components/v2/V2CreateSheet.tsx",
  "src/components/v2/V2FileDirectoryControls.tsx",
  "src/components/v2/V2FilesSurface.tsx",
  "src/components/v2/V2FriendsSurface.tsx",
  "src/components/v2/V2HomeSurface.tsx",
  "src/components/v2/V2Shell.tsx",
].map((path) => readFileSync(resolve(path), "utf8"))

describe("V2 desktop sidebar style contract", () => {
  it("keeps primary destinations visible above contacts in a three-column grid", () => {
    expect(styles).not.toContain(".v2-mobile-app-menu__actions")
    expect(styles).toMatch(
      /\.v2-mobile-primary-navigation \{[\s\S]*?grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/
    )
    expect(styles).not.toContain(
      ".v2-mobile-app-menu__footer .v2-create-control"
    )
    const pinned = styles.match(
      /\.v2-mobile-app-menu__navigation \{([^}]+)\}/
    )![1]
    expect(pinned).toContain("flex: none")
    expect(pinned).not.toMatch(/position: (fixed|absolute)/)
    expect(styles).toMatch(
      /\.v2-mobile-app-menu__body \{[^}]*min-height: 0;[^}]*flex: 1;[^}]*overflow: hidden;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-primary-navigation \.v2-tab-button \{[^}]*min-height: 56px;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-app-menu__header,\s*\.v2-mobile-app-menu__footer \{[^}]*var\(--v2-canvas\)/
    )
    expect(mobileMenuSource).not.toContain("V2WorkspaceStrip")
    expect(styles).not.toContain(".v2-mobile-app-menu__spaces")
  })

  it("uses one 1024px desktop boundary across the V2 shell", () => {
    expect(styles).toContain("@media (min-width: 1024px)")
    expect(styles).toContain("@media (max-width: 1023px)")
    expect(styles).not.toContain("@media (min-width: 960px)")
    expect(styles).not.toContain("@media (max-width: 959px)")
    for (const source of responsiveSources) {
      expect(source).toContain("V2_DESKTOP_MEDIA_QUERY")
      expect(source).not.toContain("(min-width: 960px)")
    }
  })

  it("uses flat theme surfaces instead of decorative gradients", () => {
    expect(finalDesktopStyles).toContain("background: var(--v2-canvas)")
    expect(finalDesktopStyles).toContain("background: var(--v2-surface)")
    expect(finalDesktopStyles).toContain("background-image: none")
    expect(finalDesktopStyles).toContain("box-shadow: none !important")
    expect(finalDesktopStyles).toContain("backdrop-filter: none")
    expect(finalDesktopStyles).not.toContain("linear-gradient(")
    expect(finalDesktopStyles).not.toContain("radial-gradient(")
  })

  it("keeps the desktop rail and locally bounded mobile navigation without legacy rail states", () => {
    expect(shellSource).toContain("<V2DesktopSidebarBoundary")
    expect(shellSource).toContain("function V2DesktopSidebarBoundary(props:")
    expect(shellSource).toMatch(
      /<V2MobileAppMenu\s+onClose=\{props\.onClose\}\s*\/>/
    )
    expect(shellSource).toMatch(
      /<V2StudioSidebar\s+collapsed=\{props\.collapsed\}\s+onToggle=\{props\.onToggle\}\s*\/>/
    )
    expect(mobileMenuSource).toMatch(
      /<V2StudioSidebar\s+mobile\s+onToggle=\{props\.onClose\}\s+onNavigate=\{navigate\}\s*\/>/
    )
    expect(studioSidebarSource).toContain("<Loading")
    expect(shellSource).not.toContain("V2GlobalRail")
    expect(shellSource).not.toContain("has-desktop-global-rail")
    expect(shellSource).not.toContain("shouldShowV2MasterSidebar")
    expect(finalDesktopStyles).not.toContain("has-desktop-global-rail")
    expect(styles).toContain(".v2-desktop-global-rail")
  })

  it("folds the desktop sidebar to nothing, with no icon rail track, and keeps the destinations in the launcher", () => {
    // DITTO-1753: the rail is gone; the destinations are in the launcher in
    // the panel header and, while folded, in the shell's top-bar controls.
    expect(studioSidebarSource).not.toContain("V2_PRIMARY_DESTINATIONS")
    expect(studioSidebarSource).not.toContain("v2-studio-primary-nav")
    expect(studioSidebarSource).toContain('"v2-studio-sidebar is-paned"')
    expect(studioSidebarSource).toContain("<V2Launcher")
    expect(shellSource).toContain("<V2Launcher")
    expect(studioStyles).toMatch(/--v2-desktop-rail-width: 0px;/)
    expect(studioStyles).not.toMatch(/--v2-desktop-rail-width: [1-9]/)
    expect(studioStyles).not.toContain(".v2-studio-rail")
    expect(studioStyles).not.toContain(".is-railed")
    expect(studioStyles).toMatch(
      /\.v2-studio-sidebar\.is-paned \{[^}]*display: flex;[^}]*flex-direction: column;/
    )
  })
})
