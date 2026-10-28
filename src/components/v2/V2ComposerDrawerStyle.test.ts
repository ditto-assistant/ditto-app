import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const feed = readFileSync(resolve("src/components/ChatFeed.tsx"), "utf8")
const feedStyles = readFileSync(resolve("src/components/ChatFeed.css"), "utf8")
const connectorSurface = readFileSync(
  resolve("src/components/v2/V2ConnectorChatSurface.tsx"),
  "utf8"
)

describe("V2 mobile composer drawer styles", () => {
  it("does not reserve an empty dock track below an active composer", () => {
    const commandRegion = styles.match(
      /\.v2-product-shell \.v2-mobile-command-region \{([^}]*)\}/
    )?.[1]
    expect(commandRegion).toContain("grid-template-rows: auto;")
    expect(commandRegion).not.toContain("--v2-mobile-dock-height")
    expect(commandRegion).toContain("row-gap: 0;")
  })
  it("removes bottom primary navigation without remounting the retained composer", () => {
    expect(feed).not.toContain("V2MobileNavigation")
    expect(feed).toContain("<Show when={keepComposerMounted()}>")
    expect(feed).toContain(
      'classList={{ "is-composer-hidden": !showComposer() }}'
    )
    expect(styles).toMatch(
      /\.v2-mobile-command-region\.is-composer-hidden \{\s*display: none;/
    )
  })
  it("reserves a complete controls shelf before the composer row", () => {
    expect(styles).toMatch(
      /\.v2-mobile-command-region \.composer-form-body \{[\s\S]*?grid-template-rows: 0 auto;/
    )
    expect(styles).toMatch(
      /\.composer-form-body:is\([\s\S]*?\[data-v2-composer-layout="context"\],[\s\S]*?\[data-v2-composer-layout="scroll"\][\s\S]*?\) \{[\s\S]*?min-height: 108px !important;[\s\S]*?grid-template-rows: 52px auto;/
    )
  })

  it("keeps the recipient and both destination choices visible before composing", () => {
    const shelf = feedStyles.match(
      /\.connector-destination-shelf\s*\{([^}]*)\}/
    )?.[1]
    expect(shelf).toContain("justify-content: center")
    expect(shelf).not.toMatch(/visibility:\s*hidden|opacity:\s*0/)
    expect(feedStyles).not.toMatch(
      /\.connector-destination-shelf\s*\{[^}]*visibility:\s*hidden/
    )
    expect(feedStyles).toMatch(
      /\.connector-destination-shelf \.v2-connector-mode-option\[aria-pressed\]\s*\{[^}]*pointer-events:\s*auto;/
    )
    expect(feedStyles).toContain(
      "min-height: max(var(--connector-composer-space, 86px), 188px)"
    )
    expect(connectorSurface).toContain('class="v2-connector-composer-dock"')
  })

  it("keeps Add compact and lets the trailing column fit Stop plus Queue", () => {
    expect(styles).toMatch(
      /\.v2-mobile-command-region \{[\s\S]*?--v2-composer-plus-control: 48px;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-command-region \.composer-form-body \{[\s\S]*?grid-template-columns: var\(--v2-composer-plus-control\) minmax\(0, 1fr\) auto;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-command-region \.v2-composer-plus-slot button \{[\s\S]*?width: var\(--v2-composer-plus-control\) !important;[\s\S]*?min-height: var\(--v2-composer-plus-control\) !important;/
    )
  })

  it("keeps the native iOS first-focus caret on the textarea layer", () => {
    expect(styles).toMatch(
      /body\.platform-native\.platform-ios\s+\.v2-product-shell\s+\.v2-mobile-command-region\s+\.composer-message-box-row\s+textarea \{[\s\S]*?transform: translateZ\(0\);/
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
      /\.v2-product-shell \.composer-message-box-row textarea \{[\s\S]*?max-height: 200px !important;/
    )
  })

  it("lets the mobile composer row grow with the textarea", () => {
    const mobileComposerRule = styles.match(
      /\.v2-mobile-command-region \.composer-message-box-row \{([^}]*)\}/
    )?.[1]

    expect(mobileComposerRule).toMatch(/min-height: 48px;/)
    expect(mobileComposerRule).not.toMatch(/(^|;)\s*height:/)
  })

  // The @ mention popover is absolutely positioned above the row
  // (`bottom-full`), so clipping the row hides the whole picker.
  it("does not clip the mention popover above the mobile composer row", () => {
    const mobileComposerRule = styles.match(
      /\.v2-mobile-command-region \.composer-message-box-row \{([^}]*)\}/
    )?.[1]

    expect(mobileComposerRule).toMatch(/overflow: visible;/)
    expect(mobileComposerRule).toMatch(
      /border-radius: calc\(var\(--v2-composer-control\) \/ 2\);/
    )
    expect(styles).toMatch(
      /\.v2-mobile-command-region\s+\.composer-message-box-row:has\(\[data-repo-mention-popover\]\) \{\s*z-index: 3;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-command-region\s+\.composer-message-box-row\s+\.composer-mention-overlay \{\s*border-radius: inherit;/
    )
  })
})

describe("V2 rich composer mentions", () => {
  it("renders mention text once while preserving the native caret", () => {
    expect(styles).toMatch(
      /textarea\[data-has-composer-mentions="true"\] \{[\s\S]*?color: transparent !important;[\s\S]*?-webkit-text-fill-color: transparent !important;[\s\S]*?caret-color: var\(--v2-ink\) !important;/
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

it("measures the shared audience cue instead of reserving a duplicate private caption", () => {
  expect(feed).not.toContain("connector-private-context-label")
  expect(feedStyles).not.toContain("connector-private-context-label")
  expect(feed).toContain(
    "Math.ceil(destination.getBoundingClientRect().height) + 16"
  )
})
