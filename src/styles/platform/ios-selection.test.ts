import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8")

const iosCSS = read("./ios.css")

describe("native iOS selection policy", () => {
  it("opts preview content back into selection inside shell chrome", () => {
    expect(iosCSS).toMatch(
      /body\.platform-native\.platform-ios \.v2-preview-canvas\s*\{[^}]*-webkit-user-select:\s*text;[^}]*user-select:\s*text;[^}]*-webkit-touch-callout:\s*default;/
    )
  })

  it("keeps document prose selectable by default", () => {
    expect(iosCSS).not.toMatch(
      /body\.platform-native\.platform-ios\s*{[^}]*user-select:\s*none/s
    )

    for (const proseSelector of [
      ".connector-bubble",
      ".agent-job-detail",
      ".subject-surface",
    ])
      expect(iosCSS).not.toContain(proseSelector)
  })

  it("scopes selection suppression to production chrome", () => {
    const chromeRule = iosCSS.match(
      /body\.platform-native\.platform-ios\s+:is\(([\s\S]*?)\)\s*{\s*-webkit-user-select:\s*none;\s*user-select:\s*none;/
    )?.[1]

    expect(chromeRule).toBeDefined()
    for (const selector of [
      "nav",
      "button",
      '[role="button"]',
      ".v2-desktop-sidebar",
      ".v2-mobile-sidebar",
      ".v2-shell-header",
      ".messages-scroll-view",
    ])
      expect(chromeRule).toContain(selector)

    const selectors = chromeRule?.split(",").map((selector) => selector.trim())
    expect(selectors).not.toContain("aside")
    expect(selectors).not.toContain("header")
    expect(selectors).not.toContain(".v2-card-conversation")
    expect(iosCSS).not.toMatch(/\.select-all\s*\{[^}]*user-select:\s*none/s)
  })

  it("tracks the real markup used by chrome and non-chat prose", () => {
    const contracts = [
      [
        "../../components/v2/V2Shell.tsx",
        [
          'class="v2-desktop-sidebar"',
          'class="v2-mobile-sidebar is-app-menu"',
          'class="v2-shell-header"',
          'class="v2-header-context-drawer"',
          "<V2ContextRightPane headerDrawer />",
        ],
      ],
      [
        "../../components/v2/V2ConnectorChatSurface.tsx",
        ['class="connector-bubble"'],
      ],
      // Task runs render through the chat's own ChatMessage (JobTranscript).
      ["../../components/agent-tasks/JobTranscript.tsx", ["<ChatMessage"]],
      ["../../components/SubjectSurface.tsx", ["<MarkdownRenderer"]],
      [
        "../../components/v2/V2FilesSurface.tsx",
        ['<aside class="v2-files-document-pane"', "<V2FilePreview"],
      ],
      [
        "../../components/v2/V2FilesRightPane.tsx",
        ["<aside", 'data-testid="v2-files-right-pane"', "<V2FilePreview"],
      ],
      [
        "../../components/v2/V2FilePreview.tsx",
        ['class="v2-preview-canvas"', 'class="v2-plain-text-preview"'],
      ],
      ["../../components/MCPKeys/NewKeyDisplay.tsx", ["select-all"]],
      [
        "../../components/v2/V2ContextRightPane.tsx",
        ['id="v2-context-panel-files"', "<V2FilesRightPaneContent"],
      ],
    ] as const

    for (const [path, markers] of contracts) {
      const source = read(path)
      for (const marker of markers) expect(source).toContain(marker)
    }
  })
})
