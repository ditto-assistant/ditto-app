import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8")

const iosCSS = read("./ios.css")

describe("native iOS selection policy", () => {
  it("opts preview content back into selection inside shell chrome", () => {
    expect(iosCSS).toMatch(
      /body\.platform-native\.platform-ios \.preview-canvas\s*\{[^}]*-webkit-user-select:\s*text;[^}]*user-select:\s*text;[^}]*-webkit-touch-callout:\s*default;/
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
      ".desktop-sidebar",
      ".mobile-sidebar",
      ".shell-header",
      ".messages-scroll-view",
    ])
      expect(chromeRule).toContain(selector)

    const selectors = chromeRule?.split(",").map((selector) => selector.trim())
    expect(selectors).not.toContain("aside")
    expect(selectors).not.toContain("header")
    expect(selectors).not.toContain(".card-conversation")
    expect(iosCSS).not.toMatch(/\.select-all\s*\{[^}]*user-select:\s*none/s)
  })

  it("tracks the real markup used by chrome and non-chat prose", () => {
    const contracts = [
      [
        "../../components/shell/Shell.tsx",
        [
          'class="desktop-sidebar"',
          'class="mobile-sidebar is-app-menu"',
          'class={["shell-header",',
          'class="header-context-drawer"',
          "<ContextRightPane\n              headerDrawer\n",
        ],
      ],
      [
        "../../components/shell/ConnectorChatSurface.tsx",
        ['class="connector-bubble"'],
      ],
      ["../../components/agent-tasks/AgentJobDetail.tsx", ["<JobTranscript"]],
      ["../../components/agent-tasks/JobTranscript.tsx", ["<ChatMessage"]],
      ["../../components/SubjectSurface.tsx", ["<MarkdownRenderer"]],
      [
        "../../components/files/FilesSurface.tsx",
        ['<aside class="files-document-pane"', "<FilePreview"],
      ],
      [
        "../../components/files/FilesRightPane.tsx",
        ["<aside", 'data-testid="v2-files-right-pane"', "<FilePreview"],
      ],
      [
        "../../components/files/FilePreview.tsx",
        ['class="preview-canvas"', 'class="plain-text-preview"'],
      ],
      ["../../components/MCPKeys/NewKeyDisplay.tsx", ["select-all"]],
      [
        "../../components/shell/ContextRightPane.tsx",
        ['id="v2-context-panel-files"', "<FilesRightPaneContent"],
      ],
    ] as const

    for (const [path, markers] of contracts) {
      const source = read(path)
      for (const marker of markers) expect(source).toContain(marker)
    }
  })
})
