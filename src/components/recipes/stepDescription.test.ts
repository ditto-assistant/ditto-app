import { describe, expect, it } from "vitest"
import {
  abilityList,
  goalDescription,
  scriptDescription,
  toolAbility,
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
      "Searches your memories, then saves a file"
    )
  })

  it("names every app a script uses, in the order it calls them", () => {
    const script = `const { pullRequests } = await tools.github.list_pull_requests({})
const notes = await tools.read_links({ urls: [] })
await tools.slack__send_message({ text: "x" })
return tools.github.list_pull_requests({})`
    expect(scriptDescription(script, t)).toBe(
      "Lists pull requests on GitHub, reads web pages, then posts to Slack"
    )
  })

  it("says what a step can't do or needs an OK for", () => {
    expect(toolAbility("read_links", t)).toBe("read web pages")
    expect(toolAbility("slack__send_message", t)).toBe("post to Slack")
    expect(abilityList(["read web pages", "create images"], t)).toBe(
      "read web pages or create images"
    )
  })

  it("lets translated connected titles put the action first", () => {
    const translated = ((s: string, vars?: Record<string, string>) =>
      s === "{{app}} · {{action}}"
        ? [vars?.action, vars?.app].join(" / ")
        : s) as typeof t
    expect(toolActionTitle("my_app__sync_files", translated)).toBe(
      "Sync files / My app"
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

  it("names the action instead of an opaque provider prefix on approval chips", () => {
    expect(toolActionTitle("t3_code__t3_thread_read", t)).toBe(
      "T3 Code · T3 thread read"
    )
    expect(toolActionTitle("my_app__sync_files", t)).toBe("My app · Sync files")
  })

  it("knows which tools send, post or delete", () => {
    for (const name of [
      "slack__send_message",
      "gmail__send_email",
      "notion__delete_page",
      "send_email",
      "discord__create_message",
      "github__add_comment",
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

describe("goalDescription tolerance for an old stored goal", () => {
  it("hides the instruction in the wording the backend stores today", () => {
    expect(
      goalDescription(
        'Compare what each service charges. Finish with your answer as JSON: your final message must be ONLY this JSON object, with nothing before or after it and no code fence. {"summary": the full result itself in markdown, "suggestions": up to 3 things I can do next}'
      )
    ).toBe("Compare what each service charges.")
  })

  it("leaves a goal as written when it carries no instruction", () => {
    // What the backend sends now: the goal alone, with suggestNextSteps true.
    expect(goalDescription("Compare what each service charges.")).toBe(
      "Compare what each service charges."
    )
    // A goal that only mentions JSON is the author's own words.
    expect(goalDescription("Return the prices as JSON.")).toBe(
      "Return the prices as JSON."
    )
  })
})
