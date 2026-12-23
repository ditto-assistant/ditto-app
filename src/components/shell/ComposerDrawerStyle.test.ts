import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const studioChatStyles = readFileSync(
  resolve("src/components/shell/StudioChat.css"),
  "utf8"
)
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
  it("lays the phone composer out as one card: the field, then one action line", () => {
    // DITTO-2180: the field takes a full line on top; Add, the context chips
    // and Live/Send share the line under it.
    const body = styles.match(
      /\.product-shell \.mobile-command-region \.composer-form-body \{([^}]*)\}/
    )?.[1]
    expect(body).toContain("display: flex !important;")
    expect(body).toContain("flex-wrap: wrap;")
    expect(styles).toMatch(
      /\.mobile-command-region \.composer-form-body > \* \{\s*flex: 0 0 100%;/
    )
    expect(styles).toMatch(
      /\.mobile-command-region \.composer-plus-slot \{[^}]*order: 1;[^}]*flex: none;/
    )
    expect(styles).toMatch(
      /\.mobile-command-region \.composer-send-slot \{\s*order: 3;\s*flex: none;\s*margin-left: auto;/
    )
    // No flow adds a row of its own above the field any more.
    expect(styles).not.toMatch(
      /data-v2-composer-flow="(?:context|summary-preview)"\]\s*\)?\s*\{\s*min-height: \d+px !important;/
    )
  })

  it("lifts a growing draft over the feed instead of shrinking the feed", () => {
    const sendMessage = readFileSync(
      resolve("src/components/SendMessage.tsx"),
      "utf8"
    )
    expect(sendMessage).toContain(
      'feed.style.setProperty("--composer-growth", growth)'
    )
    // Published as the draft changes too, not only from the observer, so the
    // feed never resizes for a frame and the scroll controller never reacts.
    expect(sendMessage).toMatch(
      /\(\) =>\s*\[\s*composerFieldElement\(\),\s*composerText\(\),\s*showUsageLimitCard\(\),\s*composerExpanded\(\),\s*hasComposerAttachments\(\),\s*isDesktopViewport\(\),?\s*\] as const,\s*\(\[textarea, , blocked, , , desktop\]\) => \{\s*if \(textarea && !blocked && !desktop\)\s*publishComposerGrowth\(textarea\)/
    )
    expect(styles).toMatch(
      /\.product-shell \.mobile-command-region \{[^}]*margin: calc\(-1 \* var\(--composer-growth, 0px\)\) 0 0;/
    )
    expect(styles).toMatch(
      /\.product-shell \.messages-container \{\s*--chat-feed-bottom-reserve: calc\(18px \+ var\(--composer-growth, 0px\)\);/
    )
    // The floating context-row overlay and its fixed reserve are gone.
    expect(styles).not.toContain(
      "--chat-feed-bottom-reserve: calc(18px + 48px)"
    )
  })

  it("opens the model drawer and picker above the composer, not inside it", () => {
    // DITTO-2108: no layout sets the composer's height; the in-flow shape
    // (data-v2-composer-flow) does, so opening one never changes the
    // transcript's height.
    expect(styles).not.toMatch(
      /\.composer-form-body:is\(\s*\[data-v2-composer-layout="model"\],\s*\[data-v2-composer-layout="picker"\](?:,\s*\[data-v2-composer-layout="summary"\])?\s*\) \{\s*min-height/
    )
    expect(styles).toMatch(
      /:is\(\s*\.composer-model-drawer-panel,\s*\.composer-model-picker-panel\s*\) \{\s*position: absolute;[\s\S]*?bottom: calc\(100% \+ 8px\);/
    )
    // No layout grows the composer by an overlay's height any more.
    expect(styles).not.toMatch(
      /grid-template-rows: var\(--app-mobile-(?:model-drawer|picker|summary)-height\)/
    )
    expect(styles).not.toMatch(
      /min-height: calc\(var\(--app-mobile-(?:model-drawer|picker|summary)-height\)/
    )
  })

  it("keeps connected destination choices persistently visible and clickable on blur", () => {
    const shelf = feedStyles.match(
      /\.connector-destination-shelf\s*\{([^}]*)\}/
    )?.[1]
    expect(shelf).toContain("justify-content: center")
    expect(shelf).toContain("pointer-events: none")
    expect(shelf).not.toMatch(/visibility:\s*hidden|opacity:\s*0/)
    expect(feedStyles).toMatch(
      /\.connector-destination-shelf \.connector-mode-option\[aria-pressed\]\s*\{[^}]*pointer-events:\s*auto;/
    )
    expect(feedStyles).not.toMatch(
      /@supports selector\(:has\(\*\)\)\s*\{\s*\.connector-destination-shelf/
    )
    expect(feedStyles).not.toMatch(
      /\.connector-destination-shelf\s*\{[^}]*(?:visibility:\s*hidden|opacity:\s*0)/
    )
  })

  it("reserves stable connected dock height and overlap across focus and blur", () => {
    const dockRule = feedStyles.match(
      /\.product-shell \.has-inline-connector \.connector-composer-dock,\s*\.product-shell\s+\.has-inline-connector\s+>\s+\.mobile-command-region:not\(\.is-composer-hidden\)\s*\{([^}]*)\}/
    )?.[1]
    expect(dockRule).toContain(
      "min-height: max(var(--connector-composer-space, 86px), 188px)"
    )
    expect(dockRule).toContain(
      "var(--connector-destination-space, 60px) + env(safe-area-inset-bottom)"
    )
    expect(dockRule).toContain("flex-shrink: 0;")
    expect(feedStyles).toMatch(
      /\.product-shell \.has-inline-connector \.connector-composer-dock\s*\{[^}]*pointer-events:\s*none;/
    )
    expect(feedStyles).toMatch(
      /\.product-shell \.has-inline-connector \.connector-composer\s*\{[^}]*pointer-events:\s*auto;/
    )
    expect(feedStyles).toContain("--connector-dock-overlap:")
    expect(feedStyles).not.toMatch(
      /\.chat-feed-container\.has-inline-connector:not\(\s*:has\([\s\S]*?\.connector-composer-dock/
    )
    expect(feedStyles).not.toMatch(
      /\.chat-feed-container\.has-inline-connector:not\(\s*:has\([\s\S]*?\.connector-composer\s*\{/
    )
    expect(connectorSurface).toContain('class="connector-composer-dock"')
  })

  it("keeps Add and Send at the 44px touch minimum", () => {
    expect(styles).toMatch(
      /\.mobile-command-region \{[\s\S]*?--app-composer-control: 44px;[\s\S]*?--app-composer-plus-control: 44px;/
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

    expect(mobileComposerRule).toMatch(
      /min-height: var\(--app-composer-control\);/
    )
    expect(mobileComposerRule).not.toMatch(/(^|;)\s*height:/)
  })

  it("lets a phone draft grow to a third of the viewport, then scroll", () => {
    expect(styles).toMatch(
      /\.mobile-command-region \.composer-message-box-row textarea \{[^}]*max-height: 33dvh !important;/
    )
  })

  // The @ mention popover is absolutely positioned above the row
  // (`bottom-full`), so clipping the row hides the whole picker.
  it("does not clip the mention popover above the mobile composer row", () => {
    const mobileComposerRule = styles.match(
      /\.mobile-command-region \.composer-message-box-row \{([^}]*)\}/
    )?.[1]

    expect(mobileComposerRule).toMatch(/overflow: visible;/)
    // The card carries the radius; the field has no surface of its own.
    expect(mobileComposerRule).toMatch(/border-radius: 0;/)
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
  const dock = feedStyles.match(
    /\.connector-composer-dock,[^{]+\{([^}]*)\}/
  )?.[1]
  expect(dock).toContain("min-height: max(var(--connector-composer-space")
  expect(dock).not.toContain("calc(124px +")
  expect(label).not.toMatch(/(?:^|;)\s*bottom\s*:/)
  expect(feed).toContain(
    "Math.ceil(destination.getBoundingClientRect().height) + 16"
  )
})

describe("composer reply preview and audio bar layout", () => {
  it("spans the reply banner across all composer grid columns above the textarea", () => {
    expect(studioChatStyles).toMatch(
      /\.composer-form-body\s*>\s*:is\([\s\S]*?\.composer-reply-banner,[\s\S]*?\)\s*\{[\s\S]*?grid-column:\s*1 \/ -1;[\s\S]*?grid-row:\s*auto;[\s\S]*?order:\s*0;/
    )
    expect(styles).toMatch(
      /\.product-shell \.composer-form-body > \.composer-reply-banner\s*\{[\s\S]*?grid-column:\s*1 \/ -1;/
    )
  })

  it("places the inline voice recorder bar on its own row so it never overlaps banners or text", () => {
    const studioRecorder = studioChatStyles.match(
      /\.composer-form-body\[data-voice-recording="true"\]\s+\[data-testid="inline-voice-recorder"\]\s*\{([^}]*)\}/
    )?.[1]
    expect(studioRecorder).toContain("grid-column: 1 / -1;")
    expect(studioRecorder).toContain("grid-row: auto;")
    expect(studioRecorder).toContain("order: 1;")
    expect(studioRecorder).not.toContain("grid-row: 1;")

    const appRecorder = styles.match(
      /\.product-shell \.composer-form-body \[data-testid="inline-voice-recorder"\]\s*\{([^}]*)\}/
    )?.[1]
    expect(appRecorder).toContain("grid-column: 1 / -1;")
    expect(appRecorder).toContain("grid-row: auto;")
    expect(appRecorder).toContain("order: 1;")
    expect(appRecorder).not.toContain("grid-row: 1;")

    expect(studioChatStyles).toMatch(
      /\.mobile-command-region\s+\.composer-form-body\[data-voice-recording="true"\]\s+\.composer-context-deck\s*\{\s*display:\s*none !important;/
    )
  })

  it("keeps the composer textarea visible above the dictation controls during live dictation without overlapping controls", () => {
    expect(studioChatStyles).toMatch(
      /\.composer-form-body\[data-voice-recording="true"\]:not\(\s*\[data-voice-dictating="true"\]\s*\)\s*\.composer-message-box-row\s*\{\s*display:\s*none !important;/
    )
    expect(studioChatStyles).toMatch(
      /\.composer-form-body\[data-voice-dictating="true"\]\s*\.composer-message-box-row\s*\{[\s\S]*?grid-column:\s*1 \/ -1;[\s\S]*?grid-row:\s*auto;[\s\S]*?order:\s*0;/
    )
    expect(styles).toMatch(
      /\.composer-form-body\[data-voice-recording="true"\]:not\(\s*\[data-voice-dictating="true"\]\s*\)\s*\.composer-message-box-row\s*\{\s*display:\s*none !important;/
    )
    expect(styles).toMatch(
      /\.composer-form-body\[data-voice-dictating="true"\]\s*\.composer-message-box-row\s*\{[\s\S]*?grid-column:\s*1 \/ -1;[\s\S]*?grid-row:\s*auto;[\s\S]*?order:\s*0;/
    )
  })

  it("clears the desktop context deck above the composer when the read-aloud audio bar is visible", () => {
    expect(studioChatStyles).toMatch(
      /\.audio-controls-overlay:has\([\s\S]*?\[data-v2-composer-layout="context"\][\s\S]*?\)\s*\{\s*margin-bottom:\s*64px;/
    )
  })
})
