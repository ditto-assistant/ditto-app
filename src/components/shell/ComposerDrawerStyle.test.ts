import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const feed = readFileSync(resolve("src/components/ChatFeed.tsx"), "utf8")
const feedStyles = readFileSync(resolve("src/components/ChatFeed.css"), "utf8")
const connectorSurface = readFileSync(
  resolve("src/components/shell/ConnectorChatSurface.tsx"),
  "utf8"
)

describe("V2 mobile composer drawer styles", () => {
  it("does not reserve an empty dock track below an active composer", () => {
    const commandRegion = styles.match(
      /\.product-shell \.mobile-command-region \{([^}]*)\}/
    )?.[1]
    expect(commandRegion).toContain("grid-template-rows: auto;")
    expect(commandRegion).not.toContain("--app-mobile-dock-height")
    expect(commandRegion).toContain("row-gap: 0;")
  })
  it("removes bottom primary navigation without remounting the retained composer", () => {
    expect(feed).not.toContain("MobileNavigation")
    expect(feed).toContain("<Show when={keepComposerMounted()}>")
    expect(feed).toContain('{ "is-composer-hidden": !showComposer() }')
    expect(styles).toMatch(
      /\.mobile-command-region\.is-composer-hidden \{\s*display: none;/
    )
  })
  it("reserves a complete controls shelf before the composer row", () => {
    expect(styles).toMatch(
      /\.mobile-command-region \.composer-form-body \{[\s\S]*?grid-template-rows: 0 auto;/
    )
    // Only a row that is there regardless of focus is in flow (a code task's
    // workspace chip); the composer's height follows the flow, not the layout.
    expect(styles).toMatch(
      /\.composer-form-body:is\([\s\S]*?\[data-v2-composer-flow="context"\],[\s\S]*?\[data-v2-composer-layout="scroll"\][\s\S]*?\) \{[\s\S]*?min-height: 108px !important;[\s\S]*?grid-template-rows: 52px auto;/
    )
    expect(styles).not.toMatch(
      /\.composer-form-body:is\(\s*\[data-v2-composer-layout="context"\],\s*\[data-v2-composer-layout="scroll"\]\s*\) \{\s*min-height: 108px/
    )
  })

  it("overlays the focus-revealed context row on the feed and reserves room for it", () => {
    // DITTO-2108, owner decision 2026-11-01.
    expect(styles).toMatch(
      /\.composer-form-body\[data-v2-composer-flow="idle"\]\s*\.composer-context-deck \{\s*position: absolute;[\s\S]*?bottom: calc\(100% \+ 12px\);/
    )
    expect(styles).toMatch(
      /\.product-shell:has\([\s\S]*?\.composer-form-body\[data-v2-composer-flow="idle"\]:not\([\s\S]*?\[data-v2-composer-layout="idle"\][\s\S]*?\)\s*\.messages-container \{\s*--chat-feed-bottom-reserve: calc\(18px \+ 48px\);/
    )
  })

  it("opens the model drawer, picker and summary above the composer, not inside it", () => {
    // DITTO-2108: no layout sets the composer's height; the in-flow shape
    // (data-v2-composer-flow) does, so opening one never changes the
    // transcript's height.
    expect(styles).not.toMatch(
      /\.composer-form-body:is\(\s*\[data-v2-composer-layout="model"\],\s*\[data-v2-composer-layout="picker"\],\s*\[data-v2-composer-layout="summary"\]\s*\) \{\s*min-height/
    )
    expect(styles).toMatch(
      /\.composer-form-body\[data-v2-composer-flow="summary-preview"\] \{\s*min-height: 100px !important;\s*grid-template-rows: 44px auto;/
    )
    expect(styles).toMatch(
      /:is\(\s*\.composer-model-drawer-panel,\s*\.composer-model-picker-panel,\s*\.composer-summary-panel\s*\) \{\s*position: absolute;[\s\S]*?bottom: calc\(100% \+ 8px\);/
    )
    // No layout grows the composer by an overlay's height any more.
    expect(styles).not.toMatch(
      /grid-template-rows: var\(--app-mobile-(?:model-drawer|picker|summary)-height\)/
    )
    expect(styles).not.toMatch(
      /min-height: calc\(var\(--app-mobile-(?:model-drawer|picker|summary)-height\)/
    )
  })

  it("does not force an empty connected composer drawer to stay expanded", () => {
    expect(feedStyles).toMatch(
      /:not\([\s\S]*?min-height:\s*0;[\s\S]*?padding-bottom:\s*env\(safe-area-inset-bottom\)/
    )
    expect(feedStyles).toMatch(
      /min-height:\s*var\(--connector-composer-space,\s*86px\)/
    )
  })

  it("centers destination choices and reveals them only while composing", () => {
    expect(feedStyles).toMatch(
      /\.connector-destination-shelf\s*\{[^}]*justify-content:\s*center;/
    )
    expect(feedStyles).toMatch(
      /\.chat-feed-container:has\([\s\S]*?\.connector-destination-shelf:focus-within[\s\S]*?\)\s*\.connector-destination-shelf\s*\{[^}]*opacity:\s*1;[^}]*visibility:\s*visible;/
    )
  })

  it("keeps destination controls visible and clickable without :has support", () => {
    const fallback = feedStyles.match(
      /\.connector-destination-shelf\s*\{([^}]*)\}/
    )?.[1]
    expect(fallback).toContain("pointer-events: none")
    expect(feedStyles).toMatch(
      /\.connector-destination-shelf \.connector-mode-option\[aria-pressed\]\s*\{[^}]*pointer-events:\s*auto;/
    )
    expect(fallback).not.toMatch(/visibility:\s*hidden|opacity:\s*0/)
    expect(feedStyles).toMatch(
      /@supports selector\(:has\(\*\)\)\s*\{\s*\.connector-destination-shelf\s*\{[^}]*pointer-events:\s*none;[^}]*opacity:\s*0;[^}]*visibility:\s*hidden;/
    )
  })

  it("keeps the destination dock expanded for disabled and action-needed composers", () => {
    const focusedDock = feedStyles.slice(
      feedStyles.indexOf("/* Both focused destinations"),
      feedStyles.indexOf("/* The idle caption")
    )
    for (const condition of [
      '.connector-composer[data-composer-disabled="true"]',
      ".connector-composer-help.is-action-needed",
    ]) {
      expect(focusedDock).toContain(condition)
    }
    expect(focusedDock).toContain(
      "min-height: max(var(--connector-composer-space, 86px), 188px)"
    )
    expect(focusedDock).toContain("--connector-dock-overlap")
    expect(connectorSurface).toContain('class="connector-composer-dock"')
  })

  it("keeps Add compact and lets the trailing column fit Stop plus Queue", () => {
    expect(styles).toMatch(
      /\.mobile-command-region \{[\s\S]*?--app-composer-plus-control: 48px;/
    )
    expect(styles).toMatch(
      /\.mobile-command-region \.composer-form-body \{[\s\S]*?grid-template-columns: var\(--app-composer-plus-control\) minmax\(0, 1fr\) auto;/
    )
    expect(styles).toMatch(
      /\.mobile-command-region \.composer-plus-slot button \{[\s\S]*?width: var\(--app-composer-plus-control\) !important;[\s\S]*?min-height: var\(--app-composer-plus-control\) !important;/
    )
  })

  it("keeps the native iOS first-focus caret on the textarea layer", () => {
    expect(styles).toMatch(
      /body\.platform-native\.platform-ios\s+\.product-shell\s+\.mobile-command-region\s+\.composer-message-box-row\s+textarea \{[\s\S]*?transform: translateZ\(0\);/
    )
  })
})

describe("V2 composer auto-grow", () => {
  // useAutoResizeTextarea grows the composer by writing an inline `height`.
  // Any `height: … !important` on the textarea outranks that inline style and
  // freezes the field at a single line — the V2 regression this guards.
  const textareaRules = [
    ...styles.matchAll(
      /\.composer-message-box-row\s+textarea\s*\{([\s\S]*?)\}/g
    ),
  ].map((match) => match[1])

  it("matches every composer textarea rule in the sheet", () => {
    expect(textareaRules.length).toBeGreaterThanOrEqual(3)
  })

  it("never pins the textarea height", () => {
    for (const rule of textareaRules) {
      expect(rule).not.toMatch(/(^|[;{]\s*)height:/)
    }
  })

  it("never keeps the composer text on a single line", () => {
    for (const rule of textareaRules) {
      expect(rule).not.toMatch(/white-space:\s*nowrap/)
    }
  })

  it("caps growth at main's 200px ceiling", () => {
    expect(styles).toMatch(
      /\.product-shell \.composer-message-box-row textarea \{[\s\S]*?max-height: 200px !important;/
    )
  })

  it("lets the mobile composer row grow with the textarea", () => {
    const mobileComposerRule = styles.match(
      /\.mobile-command-region \.composer-message-box-row \{([^}]*)\}/
    )?.[1]

    expect(mobileComposerRule).toMatch(/min-height: 48px;/)
    expect(mobileComposerRule).not.toMatch(/(^|;)\s*height:/)
  })

  // The @ mention popover is absolutely positioned above the row
  // (`bottom-full`), so clipping the row hides the whole picker.
  it("does not clip the mention popover above the mobile composer row", () => {
    const mobileComposerRule = styles.match(
      /\.mobile-command-region \.composer-message-box-row \{([^}]*)\}/
    )?.[1]

    expect(mobileComposerRule).toMatch(/overflow: visible;/)
    expect(mobileComposerRule).toMatch(
      /border-radius: calc\(var\(--app-composer-control\) \/ 2\);/
    )
    expect(styles).toMatch(
      /\.mobile-command-region\s+\.composer-message-box-row:has\(\[data-repo-mention-popover\]\) \{\s*z-index: 3;/
    )
    expect(styles).toMatch(
      /\.mobile-command-region\s+\.composer-message-box-row\s+\.composer-mention-overlay \{\s*border-radius: inherit;/
    )
  })
})

describe("V2 rich composer mentions", () => {
  it("renders mention text once while preserving the native caret", () => {
    expect(styles).toMatch(
      /textarea\[data-has-composer-mentions="true"\] \{[\s\S]*?color: transparent !important;[\s\S]*?-webkit-text-fill-color: transparent !important;[\s\S]*?caret-color: var\(--app-ink\) !important;/
    )
  })

  it("aligns the overlay with the responsive textarea padding", () => {
    expect(styles).toMatch(
      /\.composer-mention-overlay \{\s*padding: 11px 2px;[\s\S]*?font-size: 16px;[\s\S]*?line-height: 22px;/
    )
    expect(styles).toContain("padding: 13px 15px;")
    expect(styles).toContain("padding: 13px 4px;")
  })
})

it("measures the idle private caption above the input without expanding the focused dock", () => {
  const shelf = feedStyles.match(
    /\.connector-destination-shelf\s*\{([^}]*)\}/
  )?.[1]
  const label = feedStyles.match(
    /\.connector-private-context-label\s*\{([^}]*)\}/
  )?.[1]
  expect(shelf).toContain("flex-direction: column")
  expect(shelf).toContain("gap: 6px")
  expect(label).toContain("position: static")
  expect(label).toContain("display: block")
  expect(label).toContain("margin-bottom: 6px")
  expect(feed).toContain(
    ".primary-compose-shell .connector-private-context-label"
  )
  expect(feedStyles).toContain(
    "max(var(--connector-composer-space, 86px), 188px)"
  )
  expect(feedStyles).not.toContain("calc(124px +")
  expect(label).not.toMatch(/(?:^|;)\s*bottom\s*:/)
  expect(feed).toContain(
    "Math.ceil(destination.getBoundingClientRect().height) + 16"
  )
})
