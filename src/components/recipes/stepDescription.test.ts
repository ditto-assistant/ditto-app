import { describe, expect, it } from "vitest"
import {
  goalDescription,
  scriptDescription,
  toolAction,
  toolActionTitle,
  toolActsOutward,
} from "./stepDescription"

const t = ((s: string, vars?: Record<string, unknown>) =>
  s.replace(/\{\{(\w+)\}\}/g, (_, k: string) =>
    String(vars?.[k] ?? "")
  )) as Parameters<typeof scriptDescription>[1]

describe("stepDescription", () => {
  it("describes a script by the tools it calls, not its code", () => {
    const script = `const week = await tools.search_memories({ queries: ["work"] })
return await tools.save_artifact({ path: "a.md", content: "x" })`
    expect(scriptDescription(script, t)).toBe(
      "Searches your memories and saves a file"
    )
  })

  it("says what a connected-app tool does, in plain words", () => {
    expect(toolAction("slack__send_message", t)).toBe("posts to Slack")
    expect(toolAction("slack__slack_chat_post_message", t)).toBe(
      "posts to Slack"
    )
    expect(toolAction("gmail__send_email", t)).toBe("sends an email from Gmail")
    expect(toolAction("github__list_pull_requests", t)).toBe(
      "reads from GitHub"
    )
    expect(toolAction("notion__delete_page", t)).toBe("deletes in Notion")
    expect(toolAction("linear__create_issue", t)).toBe("adds to Linear")
    expect(toolAction("acmecrm__sync", t)).toBe("uses Acmecrm")
    expect(toolActionTitle("googledrive__download_file", t)).toBe(
      "Reads from Google Drive"
    )
  })

  it("knows which tools send, post or delete", () => {
    for (const name of [
      "slack__send_message",
      "gmail__send_email",
      "notion__delete_page",
      "send_email",
    ])
      expect(toolActsOutward(name)).toBe(true)
    for (const name of [
      "github__list_pull_requests",
      "linear__create_issue",
      "read_links",
      "notify_me",
    ])
      expect(toolActsOutward(name)).toBe(false)
  })

  it("falls back to a phrase for pure code", () => {
    expect(scriptDescription("return 1 + 1", t)).toBe(
      "Prepares results for the next step"
    )
  })

  it("drops the unattended instruction meant for the model", () => {
    expect(
      goalDescription(
        "Write the review. This runs unattended: never ask me questions."
      )
    ).toBe("Write the review.")
  })
})

describe("goalDescription with next steps", () => {
  it("hides the answer-format instruction meant for the model", () => {
    expect(
      goalDescription(
        'List my open promises. Finish with your answer as JSON: {"summary": …}'
      )
    ).toBe("List my open promises.")
  })
})
