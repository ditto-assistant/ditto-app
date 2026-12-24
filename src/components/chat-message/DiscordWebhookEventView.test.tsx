/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  type DiscordEventOutcome,
  parseDiscordEventSource,
  parseDiscordWebhookEvent,
} from "@/lib/discordWebhookEvent"
import { simulatorDiscordEvents } from "@/simulator/discordEventsFixture"
import DiscordWebhookEventView from "./DiscordWebhookEventView"
import {
  discordEventDescription,
  discordEventPreview,
  discordEventTitle,
} from "./discordWebhookCopy"

afterEach(cleanup)

const t = (key: string, params?: Record<string, string | number>) =>
  key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name]))

const promptOf = (id: string) =>
  simulatorDiscordEvents().find((turn) => turn.id === id)!.input![0]!.content

const show = (
  prompt: string,
  outcome: DiscordEventOutcome = "silent",
  heading = false
) =>
  render(() => (
    <DiscordWebhookEventView
      source={parseDiscordEventSource(prompt)}
      event={parseDiscordWebhookEvent(prompt)}
      prompt={prompt}
      outcome={outcome}
      showHeading={heading}
      hasResponse
      response={() => <p data-testid="reply">reply</p>}
    />
  ))

describe("Discord event copy", () => {
  const copy = (id: string) => {
    const prompt = promptOf(id)
    const event = parseDiscordWebhookEvent(prompt)
    return [
      discordEventTitle(t, parseDiscordEventSource(prompt)),
      discordEventDescription(t, event),
      discordEventPreview(t, event),
    ]
  }

  it("says who wrote what, and never the prompt's own fields", () => {
    expect(copy("discord-latest")).toEqual([
      "Discord · SN118 #118",
      "1 message in #118 · Mentioned @SN118 Agent",
      "Alice: how do I submit a security report?",
    ])
    expect(copy("discord-batch")).toEqual([
      "Discord · SN118 #118",
      "3 messages in #118",
      "3 messages from bob, Alice +1 — screenshot.png",
    ])
    expect(copy("discord-watch")).toEqual([
      "Discord watch · Security chatter",
      "Watch alert · 3 new messages",
      "3 messages from Priya, tomas — confirmed, back up now",
    ])
  })

  it("stays quiet about a prompt it cannot read", () => {
    expect(discordEventTitle(t, null)).toBe("Discord")
    expect(discordEventPreview(t, null)).toBe("")
  })
})

describe("DiscordWebhookEventView", () => {
  it("lays a batch out as messages with their quote, files and mention", () => {
    show(promptOf("discord-batch"))
    const rows = screen.getAllByTestId("discord-event-message")
    expect(rows).toHaveLength(3)
    expect(rows[0]!.querySelector("blockquote")).toHaveTextContent(
      "Replying to Aliceis the new miner image out yet?"
    )
    expect(rows[0]!.querySelector(".discord-event-content")!.textContent).toBe(
      "Yes, it went out this morning.\nRelease notes are pinned."
    )
    const link = rows[0]!.querySelector("a")!
    expect(link).toHaveAttribute(
      "href",
      "https://cdn.discordapp.com/attachments/1/2/miner-notes.pdf"
    )
    expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow")
    expect(link).toHaveTextContent("miner notes.pdf")
    expect(link).toHaveTextContent("cdn.discordapp.com")
    expect(rows[1]).toHaveTextContent("@alice99")
    expect(rows[1]!.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-04-30T03:13:00.000Z"
    )
    expect(screen.queryByText("Mentioned")).toBeNull()
    cleanup()
    show(promptOf("discord-latest"))
    expect(screen.getByText("Mentioned")).toBeTruthy()
  })

  it("keeps ids, instructions and the prompt in a closed disclosure", () => {
    const prompt = promptOf("discord-latest")
    show(prompt)
    const details = screen.getByTestId<HTMLDetailsElement>(
      "discord-event-details"
    )
    expect(details.open).toBe(false)
    expect(screen.getByTestId("discord-event-raw-prompt").textContent).toBe(
      prompt
    )
    expect(details).toHaveTextContent("Never promise emission numbers.")
    expect(details).toHaveTextContent("author_id=201 message_id=301")
    const outside = screen
      .getByTestId("discord-event-view")
      .cloneNode(true) as HTMLElement
    outside.querySelector("details")!.remove()
    expect(outside.textContent).not.toMatch(
      /connection_id|author_id|untrusted_discord|How to respond/
    )
  })

  it("shows a watch's topic, gaps and channels, and claims no reply either way", () => {
    show(promptOf("discord-watch"))
    expect(screen.getByTestId("discord-event-view")).toHaveTextContent(
      "Watching for: exploits, leaked keys, validator outages"
    )
    expect(screen.getByTestId("discord-event-gaps")).toHaveTextContent(
      "#general"
    )
    expect(screen.getAllByText("#118 (SN118)")).toHaveLength(2)
    expect(screen.queryByTestId("discord-event-outcome")).toBeNull()
  })

  it.each([
    ["replied", "Posted to Discord"],
    ["silent", "No Discord reply sent"],
    ["failed", "Discord reply failed"],
  ] as const)("labels a %s turn", (outcome, label) => {
    show(promptOf("discord-latest"), outcome)
    expect(screen.getByTestId("discord-event-outcome").textContent).toBe(label)
  })

  it.each(["live", "unknown"] as const)(
    "does not label a %s turn",
    (outcome) => {
      show(promptOf("discord-latest"), outcome)
      expect(screen.queryByTestId("discord-event-outcome")).toBeNull()
    }
  )

  it("draws markup and unsafe links from Discord as text", () => {
    show(
      promptOf("discord-latest").replace(
        "how do I submit a security report?",
        "<img src=x onerror=alert(1)> [click](javascript:alert(1))\n   [attachment: a.pdf javascript:alert(1)]"
      )
    )
    const row = screen.getByTestId("discord-event-message")
    expect(row.querySelector("img, a")).toBeNull()
    expect(row).toHaveTextContent("<img src=x onerror=alert(1)>")
    expect(row).toHaveTextContent("a.pdf")
  })

  it("shows an unknown format as readable text", () => {
    show("[Bittensor Subnet Discord v2]\nsomething new", "silent", true)
    expect(screen.getByTestId("discord-event-view")).toHaveTextContent(
      "something new"
    )
    expect(screen.getByTestId("reply")).toBeTruthy()
  })

  it("keeps the reply and an open disclosure mounted while a turn finishes", () => {
    const prompt = promptOf("discord-latest")
    const [outcome, setOutcome] = createSignal<DiscordEventOutcome>("live")
    const [event, setEvent] = createSignal(parseDiscordWebhookEvent(prompt), {
      equals: false,
    })
    let mounts = 0
    render(() => (
      <DiscordWebhookEventView
        source={parseDiscordEventSource(prompt)}
        event={event()}
        prompt={prompt}
        outcome={outcome()}
        hasResponse
        response={() => {
          mounts++
          return <p data-testid="reply">reply</p>
        }}
      />
    ))
    const reply = screen.getByTestId("reply")
    const details = screen.getByTestId<HTMLDetailsElement>(
      "discord-event-details"
    )
    fireEvent.click(details.querySelector("summary")!)
    setOutcome("replied")
    setEvent(parseDiscordWebhookEvent(prompt))
    flush()
    expect(screen.getByTestId("discord-event-outcome")).toBeTruthy()
    expect(screen.getByTestId("reply")).toBe(reply)
    expect(screen.getByTestId("discord-event-details")).toBe(details)
    expect(mounts).toBe(1)
  })
})
