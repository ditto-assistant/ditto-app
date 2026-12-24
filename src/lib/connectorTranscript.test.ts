import { describe, expect, it } from "vitest"
import { Marked } from "marked"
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
    expect(parseConnectorSource("chat:whatsapp:dm")).toEqual({
      platform: "whatsapp",
      scope: "dm",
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
    expect(messages[1].text).toBe(
      "[https://aurora-launch--pr42.web.app/](<https://aurora-launch--pr42.web.app/>)"
    )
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

  it("keeps speaker-like lines and provider markup inside a message's code fence", () => {
    const messages = parseTranscript(
      [
        "Jordan: ```text",
        "Marcus: <@U123> <https://x.dev|site>",
        "```",
        "Priya: <@U123>",
      ].join("\n"),
      "slack"
    )
    expect(messages).toHaveLength(2)
    expect(messages[0].text).toBe(
      "```text\nMarcus: <@U123> <https://x.dev|site>\n```"
    )
    expect(messages[1]).toMatchObject({ speaker: "Priya", text: "@U123" })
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
  const markdown = new Marked()
  const render = (text: string, platform: string): HTMLElement => {
    const element = document.createElement("div")
    element.innerHTML = markdown.parse(
      normalizePlatformMarkup(text, platform),
      { async: false }
    )
    return element
  }

  it("preserves Slack link labels and destinations, including escaped query parameters", () => {
    const html = render(
      "<https://x.dev/a_(b)?a=1&amp;b=2|Launch site> <https://x.dev> <mailto:team@x.dev|Email team>",
      "slack"
    )
    const links = [...html.querySelectorAll("a")]
    expect(
      links.map((link) => [link.textContent, link.getAttribute("href")])
    ).toEqual([
      ["Launch site", "https://x.dev/a_(b)?a=1&b=2"],
      ["https://x.dev", "https://x.dev"],
      ["Email team", "mailto:team@x.dev"],
    ])
  })

  it("uses supplied Slack reference labels and keeps unresolved IDs", () => {
    expect(
      normalizePlatformMarkup(
        "<@U123ABC> <@U123ABC|jordan> <#C1|general> <#C2> <!here> <!channel> <!everyone> <!subteam^S123|@support> <!subteam^S456>",
        "slack"
      )
    ).toBe(
      "@U123ABC @jordan #general #C2 @here @channel @everyone @support @S456"
    )
  })

  it("resolves group-DM users without changing explicit labels, code or other entities", () => {
    const raw =
      "<@U0B08KTL8FN> *<@U0B030MQMGE>* <@U0B08KTL8FN|Omar> <@UUNKNOWN> <#C1> `call <@U0B08KTL8FN>`\n```\n<@U0B030MQMGE>\n```"
    expect(
      normalizePlatformMarkup(raw, "slack", {
        U0B08KTL8FN: "Omar Barazanji",
        U0B030MQMGE: "Nick Anderson",
        C1: "wrong",
      })
    ).toBe(
      "@Omar Barazanji **@Nick Anderson** @Omar @UUNKNOWN #C1 `call <@U0B08KTL8FN>`\n```\n<@U0B030MQMGE>\n```"
    )
  })

  it("treats resolved names as literal text, including HTML and Markdown punctuation", () => {
    const label = "N*[i]ck &lt; <img src=x onerror=alert(1)>"
    const normalized = normalizePlatformMarkup("<@U1>", "slack", { U1: label })
    const element = document.createElement("div")
    element.innerHTML = markdown.parse(normalized, { async: false })
    expect(element.textContent?.trim()).toBe(`@${label}`)
    expect(element.querySelector("img, a, strong, em")).toBeNull()
  })

  it("renders Discord users, roles, channels and custom emoji without inventing names or images", () => {
    const html = render(
      "<@123> <@!456> <@&789> <#987> <:party_parrot:654> <a:wave:321> 🙂",
      "discord"
    )
    expect(html.textContent?.trim()).toBe(
      "@123 @456 @role:789 #987 :party_parrot: :wave: 🙂"
    )
    expect(html.querySelector("img")).toBeNull()
  })

  it.each(["telegram", "unknown", "matrix"])(
    "preserves %s text without inferring absent entity metadata",
    (platform) => {
      const raw =
        "@nina **hello** [website](https://x.dev) https://t.me/example 🙂 :custom: <@U123> a < b"
      expect(normalizePlatformMarkup(raw, platform)).toBe(raw)
    }
  )

  it("does not apply one provider's entity syntax to another", () => {
    expect(
      normalizePlatformMarkup("<@U123> <https://x.dev|site>", "discord")
    ).toBe("<@U123> <https://x.dev|site>")
    expect(normalizePlatformMarkup("<@123> <@&456> <:wave:789>", "slack")).toBe(
      "<@123> <@&456> <:wave:789>"
    )
  })

  it.each(["slack", "discord"])(
    "preserves %s inline code, escapes, links and image destinations",
    (platform) => {
      const raw =
        "`<@U123> <@123>` ``a `<https://x.dev|site>` b`` \\<@U123> \\<@123> [label <@U123> <@123>](https://x.dev/a_(b)) ![image](https://x.dev/<@123>)"
      expect(normalizePlatformMarkup(raw, platform)).toBe(raw)
    }
  )

  it.each(["```", "~~~~"])(
    "leaves %s fenced code untouched and resumes after its closing fence",
    (fence) => {
      const raw = `${fence}text\n<@U123> <https://x.dev|site>\n${fence}\n<@U123>`
      expect(normalizePlatformMarkup(raw, "slack")).toBe(
        `${fence}text\n<@U123> <https://x.dev|site>\n${fence}\n@U123`
      )
    }
  )

  it("preserves unclosed, quoted and indented code plus reference definitions", () => {
    for (const raw of [
      "```\n<@U123>",
      "> ```\n> <@U123>\n> ```",
      "    <@U123>\n\t<https://x.dev|site>",
      "[ref]: <https://x.dev|site>\n[label][ref]",
    ])
      expect(normalizePlatformMarkup(raw, "slack")).toBe(raw)
  })

  it("normalizes entities inside emphasis without replacing ordinary Markdown", () => {
    expect(
      normalizePlatformMarkup(
        "**Ask <@U123>** and _<#C1|general>_ ~~<@U456>~~ :custom: 🙂",
        "slack"
      )
    ).toBe("**Ask @U123** and _#general_ ~~@U456~~ :custom: 🙂")
  })

  it("honors Slack native emphasis while preserving Discord Markdown semantics", () => {
    const slack = render("*bold <@U123>* _italic_ ~strike <@U456>~", "slack")
    expect(slack.querySelector("strong")?.textContent).toBe("bold @U123")
    expect(slack.querySelector("em")?.textContent).toBe("italic")
    expect(slack.querySelector("del")?.textContent).toBe("strike @U456")
    const discord = render(
      "*italic <@123>* **bold** ~~strike <@456>~~",
      "discord"
    )
    expect(discord.querySelector("em")?.textContent).toBe("italic @123")
    expect(discord.querySelector("strong")?.textContent).toBe("bold")
    expect(discord.querySelector("del")?.textContent).toBe("strike @456")
  })

  it("treats labels as literal text rather than injected links, images, or HTML", () => {
    const label =
      "![steal](https://evil.test) **bold** &lt;img src=x onerror=alert(1)&gt;"
    const html = render(`<https://safe.test|${label}>`, "slack")
    expect(html.querySelectorAll("a")).toHaveLength(1)
    expect(html.querySelector("a")?.getAttribute("href")).toBe(
      "https://safe.test"
    )
    expect(html.querySelector("a")?.textContent).toBe(
      "![steal](https://evil.test) **bold** <img src=x onerror=alert(1)>"
    )
    expect(html.querySelector("img, strong, script")).toBeNull()
  })

  it("decodes only Slack's documented entities and keeps other entity-like text literal", () => {
    const html = render(
      "<https://x.dev/?q=&amp;copy;|&amp;copy; &lt;b&gt;plain&lt;/b&gt;>",
      "slack"
    )
    expect(html.querySelector("a")?.textContent).toBe("&copy; <b>plain</b>")
    expect(html.querySelector("a")?.getAttribute("href")).toBe(
      "https://x.dev/?q=&copy;"
    )
    expect(html.querySelector("b")).toBeNull()
  })

  it("can be called twice without changing already normalized content", () => {
    for (const [platform, source] of [
      ["slack", "<https://x.dev|Site> <@U123>"],
      ["discord", "<@123> <:party_parrot:456>"],
    ]) {
      const normalized = normalizePlatformMarkup(source, platform)
      expect(normalizePlatformMarkup(normalized, platform)).toBe(normalized)
    }
  })

  it("does not create links from unsafe or malformed Slack destinations", () => {
    for (const raw of [
      "<javascript:alert(1)|click>",
      "<data:text/html,bad|click>",
      "<https://|click>",
      "<https://x.dev/\u0001|click>",
    ]) {
      expect(normalizePlatformMarkup(raw, "slack")).toBe(raw)
    }
  })

  it("does not decode ordinary Slack text into HTML or invent custom emoji artwork", () => {
    const raw = "&lt;script&gt;alert(1)&lt;/script&gt; :custom_team_emoji: 🙂"
    expect(normalizePlatformMarkup(raw, "slack")).toBe(raw)
    expect(render(raw, "slack").querySelector("script, img")).toBeNull()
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
