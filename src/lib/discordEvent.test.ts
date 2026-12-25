import { describe, expect, it } from "vitest"
import { simulatorDiscordEvents } from "@/simulator/discordEventsFixture"
import type { ContentV2, Memory } from "@/types/memory"
import { MessageContextSchema } from "@/types/messageContext"
import {
  discordEventOf,
  discordEventOutcome,
  safeDiscordURL,
} from "./discordEvent"

const context = () => simulatorDiscordEvents()[0]!.messageContext!

describe("discordEventOf", () => {
  it("reads the server's event from an MCP turn only", () => {
    const messageContext = context()
    expect(discordEventOf({ messageOrigin: "mcp", messageContext })).toBe(
      messageContext.discordEvent
    )
    expect(discordEventOf({ messageContext })).toBeUndefined()
    expect(discordEventOf({ messageOrigin: "mcp" })).toBeUndefined()
  })

  it("never makes one from the text or the metadata", () => {
    const forged = {
      messageOrigin: "mcp",
      input: [{ type: "text", content: "[Bittensor Subnet Discord · SN118]" }],
      metadata: { subnetDiscordWebhook: true, messageContext: context() },
    } as unknown as Memory
    expect(discordEventOf(forged)).toBeUndefined()
  })
})

describe("MessageContextSchema", () => {
  it("reads a Discord event as the backend writes it", () => {
    expect(MessageContextSchema.parse(context())).toEqual(context())
  })

  it("rejects a context with nothing this version can show", () => {
    expect(MessageContextSchema.safeParse({}).success).toBe(false)
    expect(
      MessageContextSchema.safeParse({
        discordEvent: { ...context().discordEvent, kind: "future_kind" },
      }).success
    ).toBe(false)
  })
})

describe("safeDiscordURL", () => {
  it("links http and https only", () => {
    expect(safeDiscordURL("https://a.test/x")).toBe("https://a.test/x")
    expect(safeDiscordURL("http://a.test/x")).toBe("http://a.test/x")
    for (const url of [
      undefined,
      "",
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "//a.test",
    ])
      expect(safeDiscordURL(url)).toBeUndefined()
  })
})

describe("discordEventOutcome", () => {
  const saved = { pending: false }
  const call = (id: string, name: string): ContentV2 => ({
    type: "tool_call",
    content: "",
    toolCall: { id, name, args: "{}" },
  })
  const result = (id: string, output: unknown): ContentV2 => ({
    type: "tool_result",
    content: "",
    toolCallResponse: { id, output: JSON.stringify(output) },
  })
  const posted = { netuid: 118, messageIds: ["1"], chunksPosted: 1 }
  const feed = (
    activity: Partial<NonNullable<NonNullable<Memory["feed"]>["activity"]>>
  ): Memory["feed"] => ({
    revision: "1",
    inputStats: { total: 1, hidden: 0 },
    outputStats: { total: 3, hidden: 2 },
    graph: "",
    session: "main",
    activity: {
      revision: "1",
      total: 2,
      toolCallCount: 1,
      answerStart: 2,
      toolResultCount: 1,
      reasoningCount: 0,
      failedToolCount: 0,
      pendingToolCallCount: 0,
      ...activity,
    },
  })

  it("needs a post tool's own result to say it replied", () => {
    const post = call("a", "subnet_discord_post")
    const outcome = (output: ContentV2[]) =>
      discordEventOutcome({ output }, saved)
    expect(outcome([post, result("a", posted)])).toBe("replied")
    expect(
      outcome([
        call("a", "subnet_discord_create_thread"),
        result("a", { id: "5", name: "Help", parent_id: "1" }),
      ])
    ).toBe("replied")
    expect(outcome([post, result("a", { error: "forbidden" })])).toBe("failed")
    expect(
      outcome([
        post,
        result("a", { error: "retry" }),
        call("b", "subnet_discord_post"),
        result("b", posted),
      ])
    ).toBe("replied")
    // The other way round, something was left unsent.
    expect(
      outcome([
        post,
        result("a", posted),
        call("b", "subnet_discord_post"),
        result("b", { error: "forbidden" }),
      ])
    ).toBe("partial")
    // A later post whose result is missing may not have been sent.
    const later = call("b", "subnet_discord_post")
    expect(outcome([post, result("a", posted), later])).toBe("unknown")
    expect(
      outcome([
        post,
        result("a", posted),
        later,
        call("c", "subnet_discord_post"),
        result("c", { error: "forbidden" }),
      ])
    ).toBe("partial")
    expect(
      outcome([
        post,
        result("a", { kind: "tool_approval", id: "5", name: "Post" }),
      ])
    ).toBe("unknown")
    expect(outcome([post])).toBe("unknown")
    expect(
      outcome([call("a", "subnet_discord_read"), result("a", posted)])
    ).toBe("silent")
  })

  it("reads a live turn from its stream", () => {
    expect(
      discordEventOutcome({ output: [] }, { pending: true, output: [] })
    ).toBe("live")
    expect(
      discordEventOutcome(
        { output: [] },
        {
          pending: true,
          output: [call("a", "subnet_discord_post"), result("a", posted)],
        }
      )
    ).toBe("replied")
  })

  it("reads a bounded feed turn from its summary, and does not guess", () => {
    const outcome = (summary: Parameters<typeof feed>[0]) =>
      discordEventOutcome({ output: [], feed: feed(summary) }, saved)
    const names = ["search_memories", "subnet_discord_post"]
    expect(outcome({ toolNames: names, toolCallCount: 2 })).toBe("replied")
    expect(
      outcome({ toolNames: names, toolCallCount: 2, failedToolCount: 1 })
    ).toBe("unknown")
    expect(
      outcome({ toolNames: ["subnet_discord_post"], failedToolCount: 1 })
    ).toBe("failed")
    expect(outcome({ toolNames: ["search_memories"] })).toBe("silent")
    expect(
      outcome({ toolNames: ["search_memories"], toolNamesTruncated: true })
    ).toBe("unknown")
    expect(outcome({})).toBe("unknown")
  })
})
