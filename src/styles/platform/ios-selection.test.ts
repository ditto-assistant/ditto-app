import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8")

const iosCSS = read("./ios.css")

describe("native iOS selection policy", () => {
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
      "header",
      "button",
      '[role="button"]',
      ".v2-desktop-sidebar",
      ".v2-mobile-sidebar",
      ".v2-shell-header",
      ".v2-card-conversation",
    ])
      expect(chromeRule).toContain(selector)
  })

  it("tracks the real markup used by chrome and non-chat prose", () => {
    const contracts = [
      [
        "../../components/v2/V2Shell.tsx",
        [
          'class="v2-desktop-sidebar"',
          'class="v2-mobile-sidebar is-app-menu"',
          'class="v2-shell-header"',
        ],
      ],
      [
        "../../components/v2/V2ConnectorChatSurface.tsx",
        ['class="connector-bubble"'],
      ],
      [
        "../../components/agent-tasks/AgentJobDetail.tsx",
        ["<MarkdownRenderer"],
      ],
      ["../../components/SubjectSurface.tsx", ["<MarkdownRenderer"]],
    ] as const

    for (const [path, markers] of contracts) {
      const source = read(path)
      for (const marker of markers) expect(source).toContain(marker)
    }
  })
})
