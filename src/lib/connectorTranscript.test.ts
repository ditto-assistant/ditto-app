import { describe, expect, it } from "vitest"
import {
  normalizePlatformMarkup,
  parseConnectorSource,
  parseTranscript,
  parseTranscriptHeader,
  speakerAccent,
  speakerInitials,
} from "./connectorTranscript"

describe("parseConnectorSource", () => {
  it("recognizes the connector sources the backend writes", () => {
    expect(parseConnectorSource("chat:slack:channel")).toEqual({
      platform: "slack",
      scope: "channel",
    })
    expect(parseConnectorSource("chat:telegram:group")).toEqual({
      platform: "telegram",
      scope: "group",
    })
    expect(parseConnectorSource("chat:discord")).toEqual({
      platform: "discord",
      scope: undefined,
    })
  })

  it("returns null for non-connector sources so they fall back to markdown", () => {
    for (const source of [
      undefined,
      "",
      "mcp",
      "realtime",
      "onboarding",
      "claude-code",
      "subscribed_graph:feedback-triage",
    ]) {
      expect(parseConnectorSource(source)).toBeNull()
    }
  })

  it("keeps an unknown platform rather than dropping the transcript", () => {
    expect(parseConnectorSource("chat:matrix:room")).toEqual({
      platform: "unknown",
      scope: "room",
    })
  })
})

describe("parseTranscript", () => {
  // Shaped like a real ingested Slack channel memory (fictional cast).
  const REAL_SLACK = [
    "Priya Raman: <@U0AV3JCSKGX> do you have a link for the launch page?",
    "Marcus Webb: <https://aurora-launch--pr42.web.app/|https://aurora-launch--pr42.web.app/>",
    "Jordan Avery: It needs the launch-week banner variant",
    "Jordan Avery: It's still very much WIP.",
  ].join("\n")

  it("splits a real Slack transcript into one message per line", () => {
    const messages = parseTranscript(REAL_SLACK, "slack")
    expect(messages).toHaveLength(4)
    expect(messages.map((m) => m.speaker)).toEqual([
      "Priya Raman",
      "Marcus Webb",
      "Jordan Avery",
      "Jordan Avery",
    ])
  })

  it("marks a repeated speaker as a continuation", () => {
    const messages = parseTranscript(REAL_SLACK, "slack")
    expect(messages.map((m) => m.continuation)).toEqual([
      false,
      false,
      false,
      true,
    ])
  })

  it("normalizes Slack entities inside message bodies", () => {
    const messages = parseTranscript(REAL_SLACK, "slack")
    expect(messages[0].text).toBe(
      "@U0AV3JCSKGX do you have a link for the launch page?"
    )
    expect(messages[1].text).toBe("https://aurora-launch--pr42.web.app/")
  })

  it("keeps multi-line messages attached to their speaker", () => {
    const messages = parseTranscript(
      ["Jordan: line one", "line two", "line three", "Marcus: separate"].join(
        "\n"
      ),
      "slack"
    )
    expect(messages).toHaveLength(2)
    expect(messages[0].text).toBe("line one\nline two\nline three")
    expect(messages[1].speaker).toBe("Marcus")
  })

  // The regression that motivated looksLikeSpeaker: prose containing a colon
  // must not be mistaken for a new speaker and split mid-message.
  it("does not split on a colon inside prose", () => {
    const messages = parseTranscript(
      [
        "Jordan Avery: Latest status on V2:",
        "1) I'm working on backend endpoints",
        "2) Marcus is working on themes",
      ].join("\n"),
      "slack"
    )
    expect(messages).toHaveLength(1)
    expect(messages[0].speaker).toBe("Jordan Avery")
    expect(messages[0].text).toContain("1) I'm working on backend endpoints")
  })

  it("does not treat a long sentence ending in a colon as a speaker", () => {
    const messages = parseTranscript(
      "Here is the full list of everything we shipped this week: nothing",
      "slack"
    )
    expect(messages).toHaveLength(1)
    expect(messages[0].speaker).toBe("")
  })

  it("keeps unattributed leading text instead of dropping it", () => {
    const messages = parseTranscript(
      ["some preamble", "Marcus: hello"].join("\n"),
      "telegram"
    )
    expect(messages).toHaveLength(2)
    expect(messages[0]).toMatchObject({ speaker: "", text: "some preamble" })
    expect(messages[1].speaker).toBe("Marcus")
  })

  it("returns an empty list for empty input", () => {
    expect(parseTranscript(undefined)).toEqual([])
    expect(parseTranscript("")).toEqual([])
    expect(parseTranscript("   \n  ")).toEqual([])
  })

  it("leaves Telegram text untouched by Slack normalization", () => {
    const messages = parseTranscript("Nick: a < b and c > d", "telegram")
    expect(messages[0].text).toBe("a < b and c > d")
  })
})

describe("normalizePlatformMarkup", () => {
  it("unwraps Slack links, mentions and channels", () => {
    expect(normalizePlatformMarkup("<@U123ABC>", "slack")).toBe("@U123ABC")
    expect(normalizePlatformMarkup("<@U123ABC|jordan>", "slack")).toBe(
      "@jordan"
    )
    expect(normalizePlatformMarkup("<#C1|general>", "slack")).toBe("#general")
    expect(normalizePlatformMarkup("<https://x.dev|site>", "slack")).toBe(
      "site"
    )
    expect(normalizePlatformMarkup("<https://x.dev>", "slack")).toBe(
      "https://x.dev"
    )
  })

  it("is a no-op for non-Slack platforms", () => {
    const raw = "<@U123ABC> <https://x.dev|site>"
    expect(normalizePlatformMarkup(raw, "telegram")).toBe(raw)
    expect(normalizePlatformMarkup(raw, "discord")).toBe(raw)
  })
})

describe("parseTranscriptHeader", () => {
  it("parses the synthetic connector header", () => {
    expect(
      parseTranscriptHeader("[slack · #frontend · 2026-08-06 21:44]")
    ).toEqual({
      platform: "slack",
      channel: "#frontend",
      timestamp: "2026-08-06 21:44",
    })
  })

  it("tolerates a header with fewer segments", () => {
    expect(parseTranscriptHeader("[telegram]")).toEqual({
      platform: "telegram",
      channel: undefined,
      timestamp: undefined,
    })
  })

  it("returns null for ordinary user text", () => {
    expect(parseTranscriptHeader("what did Marcus say?")).toBeNull()
    expect(parseTranscriptHeader(undefined)).toBeNull()
  })
})

describe("speaker helpers", () => {
  it("gives one speaker a stable accent", () => {
    expect(speakerAccent("Jordan Avery")).toBe(speakerAccent("Jordan Avery"))
    expect(speakerAccent("Jordan Avery")).toBeGreaterThanOrEqual(0)
    expect(speakerAccent("Jordan Avery")).toBeLessThan(6)
  })

  it("derives initials from one or two names", () => {
    expect(speakerInitials("Jordan Avery")).toBe("JA")
    expect(speakerInitials("Marcus")).toBe("MA")
    expect(speakerInitials("")).toBe("?")
  })
})
