import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const studioStyles = readFileSync(
  resolve("src/components/v2/V2StudioShell.css"),
  "utf8"
)
const shellSource = readFileSync(
  resolve("src/components/v2/V2Shell.tsx"),
  "utf8"
)

describe("V2 desktop sidebar resize contract", () => {
  it("drives the desktop grid track from the resizable width variable", () => {
    expect(styles).toContain("var(--v2-desktop-sidebar-width, 344px)")
    // Studio's more-specific selector must agree with the base fallback.
    expect(
      studioStyles.match(/var\(--v2-desktop-sidebar-width, [^)]+\)/g)
    ).toEqual([
      "var(--v2-desktop-sidebar-width, 344px)",
      "var(--v2-desktop-sidebar-width, 344px)",
    ])
    // The collapsed rail keeps its fixed track, so a stored width can never
    // widen a sidebar the user asked to collapse.
    expect(styles).toContain(
      ".v2-product-shell.is-desktop-rail-only {\n    grid-template-columns: 64px minmax(0, 1fr);\n  }"
    )
  })

  it("gives the handle a pointer-sized hit area anchored to the panel edge", () => {
    const handle = styles.slice(
      styles.indexOf(".v2-desktop-sidebar-resizer {"),
      styles.indexOf(".v2-desktop-sidebar-resizer::after {")
    )
    expect(handle).toContain("position: absolute")
    expect(handle).toContain("right: 0")
    expect(handle).toContain("cursor: col-resize")
    // Without this a touchpad/pen drag scrolls the panel instead of resizing.
    expect(handle).toContain("touch-action: none")
    expect(styles).toContain(".v2-desktop-sidebar-resizer:focus-visible::after")
  })

  it("suppresses selection across the shell while dragging", () => {
    expect(styles).toContain(
      ".v2-product-shell.is-desktop-sidebar-resizing,\n  .v2-product-shell.is-desktop-sidebar-resizing * {"
    )
    expect(shellSource).toContain(
      '"is-desktop-sidebar-resizing": desktopSidebarResizing(),'
    )
  })

  it("exposes the handle as a keyboard-operable separator", () => {
    expect(shellSource).toContain('role="separator"')
    expect(shellSource).toContain('aria-orientation="vertical"')
    expect(shellSource).toContain('tabindex="0"')
    expect(shellSource).toContain("onKeyDown={nudgeDesktopSidebarWidth}")
    expect(shellSource).toContain("onDblClick={resetDesktopSidebarWidth}")
    const keyboard = shellSource.slice(
      shellSource.indexOf("const nudgeDesktopSidebarWidth"),
      shellSource.indexOf("const chatSearchInput")
    )
    // The window-splitter contract: nudge, jump to the extremes, restore.
    for (const key of ["ArrowLeft", "ArrowRight", "Home", "End", "Enter"]) {
      expect(keyboard).toContain(`"${key}"`)
    }
    expect(keyboard).toContain("event.shiftKey")
    // A collapsed rail has no split to drag.
    expect(shellSource).toContain(
      '<Show when={desktopSidebarCanResize()}>\n              <div\n                class="v2-desktop-sidebar-resizer"'
    )
  })

  it("persists only on gesture end so a drag writes storage once", () => {
    const finish = shellSource.slice(
      shellSource.indexOf("const finishDesktopSidebarResize"),
      shellSource.indexOf("const resetDesktopSidebarWidth")
    )
    expect(finish).toContain(
      "persistDesktopSidebarWidth(desktopSidebarWidth())"
    )
    const update = shellSource.slice(
      shellSource.indexOf("const updateDesktopSidebarResize"),
      shellSource.indexOf("const finishDesktopSidebarResize")
    )
    expect(update).not.toContain("persistDesktopSidebarWidth")
  })
})
