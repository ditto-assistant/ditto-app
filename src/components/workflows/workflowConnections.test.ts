import { describe, expect, it } from "vitest"
import { missingApps, stepToolNames } from "./workflowConnections"

describe("the apps a workflow needs", () => {
  it("offers the Ephemeris key flow, not a Composio connection", () => {
    expect(missingApps(["ephemeris__forecast"], [])).toEqual([
      {
        app: "Cascade Ephemeris",
        tools: ["ephemeris__forecast"],
        connect: { kind: "ephemeris" },
      },
    ])
    expect(
      missingApps(["ephemeris__forecast"], ["ephemeris__get_balance"])
    ).toEqual([])
  })
  it("reads every tool a step may call: its lists and its code", () => {
    expect(
      stepToolNames({
        allowedTools: ["search_web", "read_links"],
        autoApproveTools: ["read_links"],
        script: "return tools.github.list_pull_requests({})",
      })
    ).toEqual(["search_web", "read_links", "github__list_pull_requests"])
    expect(stepToolNames({})).toEqual([])
  })

  it("names an app with nothing in the catalog, with how to connect it", () => {
    const catalog = ["search_web", "github__get_pull_request"]
    expect(
      missingApps(
        [
          "github__list_pull_requests",
          "slack__send_message",
          "slack__list_channels",
          "notion__create_page",
          "gmail_send",
        ],
        catalog
      )
    ).toEqual([
      {
        app: "Slack",
        tools: ["slack__send_message", "slack__list_channels"],
        connect: { kind: "slack" },
      },
      {
        app: "Notion",
        tools: ["notion__create_page"],
        connect: { kind: "composio", toolkit: "notion" },
      },
      {
        app: "Gmail",
        tools: ["gmail_send"],
        connect: { kind: "google", service: "gmail" },
      },
    ])
  })

  it("counts an app as connected when the catalog has any tool of it", () => {
    // The exact tool isn't listed, but its app is there: not missing.
    expect(
      missingApps(["github__list_pull_requests"], ["github__create_issue"])
    ).toEqual([])
    expect(missingApps(["gmail_send"], ["gmail_list_messages"])).toEqual([])
    // Google services are separate: Calendar on doesn't mean Gmail is.
    expect(
      missingApps(["gmail_send"], ["calendar_list_events"]).map((r) => r.app)
    ).toEqual(["Gmail"])
  })

  it("claims nothing about built-ins or servers it doesn't know by name", () => {
    expect(
      missingApps(
        ["search_web", "read_links", "save_memory", "acme__do_thing"],
        []
      )
    ).toEqual([])
  })
})
