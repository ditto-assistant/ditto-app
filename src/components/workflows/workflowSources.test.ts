import { describe, expect, it } from "vitest"
import type { AutomationTool } from "@/api/automations"
import {
  allowApp,
  connectedApps,
  disallowApp,
  disconnectedApps,
  stepSources,
  toolApp,
  workflowApps,
} from "./workflowSources"

const tool = (name: string, group: string, toolkit?: string): AutomationTool =>
  ({ name, label: name, group, toolkit }) as AutomationTool

const catalog = [
  tool("search_memories", "built-in"),
  tool("calendar_list_events", "google"),
  tool("calendar_create_event", "google"),
  tool("drive_search", "google"),
  tool("gmail__fetch_emails", "composio", "Gmail"),
  tool("slack_search_messages", "slack"),
  tool("set_theme", "settings"),
]

describe("toolApp", () => {
  it("names the connected app, and nothing for built-ins", () => {
    expect(toolApp(catalog[0])).toBeNull()
    expect(toolApp(catalog[1])).toBe("Google Calendar")
    expect(toolApp(catalog[3])).toBe("Google Drive")
    expect(toolApp(catalog[4])).toBe("Gmail")
    expect(toolApp(catalog[5])).toBe("Slack")
    expect(toolApp(catalog[6])).toBeNull()
  })

  it("falls back to the composio name prefix when the toolkit is absent", () => {
    expect(toolApp(tool("notion__search", "composio"))).toBe("notion")
  })
})

describe("stepSources", () => {
  it("an empty tool list reaches every connected app", () => {
    expect(stepSources([], catalog)).toEqual({
      restricted: false,
      apps: ["Google Calendar", "Google Drive", "Gmail", "Slack"],
      blocked: [],
    })
    expect(stepSources(undefined, catalog).restricted).toBe(false)
  })

  // The reported workflow: saved steps named only built-ins, so Calendar and
  // Gmail were connected but out of reach.
  it("a built-ins-only list reaches no app and names the ones it blocks", () => {
    const got = stepSources(["search_memories"], catalog)
    expect(got.restricted).toBe(true)
    expect(got.apps).toEqual([])
    expect(got.blocked.map((a) => a.app)).toEqual([
      "Google Calendar",
      "Google Drive",
      "Gmail",
      "Slack",
    ])
  })

  it("one tool of an app is enough to reach it", () => {
    const got = stepSources(
      ["search_memories", "calendar_list_events"],
      catalog
    )
    expect(got.apps).toEqual(["Google Calendar"])
    expect(got.blocked.map((a) => a.app)).not.toContain("Google Calendar")
  })
})

describe("allowApp / disallowApp", () => {
  const gcal = connectedApps(catalog).find((a) => a.app === "Google Calendar")!

  it("adds every tool of the app once", () => {
    expect(allowApp(["search_memories", "calendar_list_events"], gcal)).toEqual(
      ["search_memories", "calendar_list_events", "calendar_create_event"]
    )
  })

  it("removes the app's tools", () => {
    expect(
      disallowApp(
        ["search_memories", "calendar_list_events", "calendar_create_event"],
        gcal
      )
    ).toEqual(["search_memories"])
  })

  // An empty list means every tool: removing the last app must not widen it.
  it("refuses a removal that would empty the list", () => {
    expect(disallowApp(["calendar_list_events"], gcal)).toBeNull()
  })
})

describe("workflowApps", () => {
  it("is the union of what the steps can read, in catalog order", () => {
    expect(
      workflowApps(
        [
          { allowedTools: ["slack_search_messages"] },
          { allowedTools: ["search_memories", "calendar_list_events"] },
        ],
        catalog
      )
    ).toEqual(["Google Calendar", "Slack"])
  })

  it("is empty when no step reaches a connected app", () => {
    expect(
      workflowApps([{ allowedTools: ["search_memories"] }], catalog)
    ).toEqual([])
  })
})

describe("disconnectedApps", () => {
  // Saved while Google Drive and composio Notion were connected; both have
  // since gone from the catalog.
  const steps = [
    { allowedTools: ["search_memories", "docs_read", "notion__search"] },
    { allowedTools: ["docs_append", "googlecalendar__events_list"] },
  ]

  it("offers one Connect per app whose tools the catalog lost", () => {
    expect(
      disconnectedApps(steps, catalog).map((r) => [r.app, r.connect, r.tools])
    ).toEqual([
      [
        "Google Docs",
        { kind: "google", service: "docs" },
        ["docs_read", "docs_append"],
      ],
      ["Notion", { kind: "composio", toolkit: "notion" }, ["notion__search"]],
      [
        "Google Calendar",
        { kind: "composio", toolkit: "googlecalendar" },
        ["googlecalendar__events_list"],
      ],
    ])
  })

  it("never offers an app that is still connected", () => {
    // Google Calendar is connected natively, so a missing composio calendar
    // action is not a reason to say "Connect Google Calendar".
    const got = disconnectedApps(
      [{ allowedTools: ["googlecalendar__events_list", "gmail__send_email"] }],
      catalog
    )
    expect(got).toEqual([])
  })

  it("is empty for a workflow whose tools are all in the catalog", () => {
    expect(
      disconnectedApps(
        [{ allowedTools: ["calendar_list_events"] }, { allowedTools: [] }],
        catalog
      )
    ).toEqual([])
  })
})
