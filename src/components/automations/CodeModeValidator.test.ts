import { describe, expect, it } from "vitest"
import { unknownToolIssues } from "./CodeModeValidator"

const t = ((m: unknown, vars?: Record<string, string>) =>
  `${(m as { id?: string; message?: string }).message ?? String(m)}|${vars?.name ?? ""}`) as never

const names = (script: string, known: string[]) =>
  unknownToolIssues(script, new Set(known), t).map((i) =>
    i.message.split("|").pop()
  )

describe("unknownToolIssues", () => {
  it("flags a tool the catalog doesn't have", () => {
    expect(names('tools.gmail__nope({})\ntools.call("x__y", {})', [])).toEqual(
      expect.arrayContaining(["gmail__nope", "x__y"])
    )
  })

  // Templates use optional apps (Slack delivery, a Gmail section) only when
  // they're connected. A guarded call works without them, so it isn't flagged.
  it("accepts optional tools the script checks for first", () => {
    const script = [
      'const has = (n) => typeof tools[n] === "function"',
      'if (has("gmail__fetch_emails")) tools.call("gmail__fetch_emails", {})',
      'if (typeof tools.slack_send_dm === "function") tools.slack_send_dm({ text: "hi" })',
      "tools.save_artifact({})",
    ].join("\n")
    expect(names(script, ["save_artifact"])).toEqual([])
  })
})
