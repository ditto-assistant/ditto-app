import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { chatPlatformActivity } from "@/lib/chatPlatformActivity"
import { ChatPlatformActivityRow } from "./ChatPlatformActivityRow"

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children?: string }) => <span>{props.children}</span>,
}))

const activity = (sourceContext: string) =>
  chatPlatformActivity({
    messageOrigin: "chat_platform",
    source: "discord",
    sourceContext,
    prompt: "@Ditto is miner 42 down?",
    response: "Checking the logs now.",
  })!

afterEach(cleanup)

describe("ChatPlatformActivityRow", () => {
  it("is one collapsed row: the label, and none of the exchange", () => {
    render(() => (
      <ChatPlatformActivityRow
        activity={activity("discord channel 1")}
        pairId="p1"
      />
    ))
    const trigger = screen.getByRole("button", {
      name: "Mentioned in Discord, agent replied",
    })
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("@Ditto is miner 42 down?")).toBeNull()
    expect(screen.queryByText("Checking the logs now.")).toBeNull()
  })

  it("shows the exchange as the platform transcript once opened", async () => {
    const { container } = render(() => (
      <ChatPlatformActivityRow
        activity={activity("discord channel 1")}
        pairId="p1"
      />
    ))
    fireEvent.click(screen.getByRole("button"))
    expect(await screen.findByText("@Ditto is miner 42 down?")).toBeTruthy()
    expect(await screen.findByText("Checking the logs now.")).toBeTruthy()
    const log = container.querySelector(".connector-transcript")
    expect(log?.getAttribute("data-platform")).toBe("discord")
    // The agent's reply is the outgoing side; their message is incoming.
    expect(
      container.querySelectorAll(".connector-message.is-own")
    ).toHaveLength(1)
  })

  it("says Messaged for a direct message", () => {
    render(() => (
      <ChatPlatformActivityRow
        activity={activity("discord direct message")}
        pairId="p1"
      />
    ))
    expect(
      screen.getByRole("button", { name: "Messaged in Discord, agent replied" })
    ).toBeTruthy()
  })
})
