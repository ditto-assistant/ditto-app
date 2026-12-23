import { flush } from "solid-js"
import { describe, expect, it } from "vitest"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import {
  BlockedSideEffectsPill,
  parseBlockedSideEffectToolResult,
} from "./BlockedSideEffectsPill"

describe("BlockedSideEffectsPill", () => {
  it("renders nothing when blockedSideEffects is absent, empty, or blank", () => {
    const { container: absent } = render(() => <BlockedSideEffectsPill />)
    expect(absent.textContent).toBe("")

    const { container: empty } = render(() => (
      <BlockedSideEffectsPill blockedSideEffects={[]} />
    ))
    expect(empty.textContent).toBe("")

    const { container: blank } = render(() => (
      <BlockedSideEffectsPill
        blockedSideEffects={[{ toolName: "   ", reason: "read_only_question" }]}
      />
    ))
    expect(blank.textContent).toBe("")
  })

  it("renders a subtle blocked-action security cue and expands details cleanly", () => {
    render(() => (
      <BlockedSideEffectsPill
        blockedSideEffects={[
          { toolName: "send_email", reason: "read_only_question" },
        ]}
      />
    ))

    const trigger = screen.getByTestId("blocked-side-effects-trigger")
    expect(trigger).toHaveTextContent(
      "Blocked unrequested action: send_email (read-only question)"
    )
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(screen.queryByTestId("blocked-side-effects-details")).toBeNull()

    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    const details = screen.getByTestId("blocked-side-effects-details")
    expect(trigger).toHaveAttribute("aria-controls", details.id)
    expect(details).toHaveTextContent("send_email")
    expect(details).toHaveTextContent("read-only question")

    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(screen.queryByTestId("blocked-side-effects-details")).toBeNull()
  })

  it("deduplicates entries and summarizes multiple blocked tools with an overflow count", () => {
    render(() => (
      <BlockedSideEffectsPill
        blockedSideEffects={[
          { toolName: "send_email", reason: "read_only_question" },
          { toolName: "send_email", reason: "read_only_question" },
          { toolName: "delete_event", reason: "read_only_question" },
          { toolName: "post_message", reason: "read_only_question" },
        ]}
      />
    ))

    const trigger = screen.getByTestId("blocked-side-effects-trigger")
    expect(trigger).toHaveTextContent(
      "Blocked unrequested actions: send_email, delete_event +1 (read-only question)"
    )

    fireEvent.click(trigger)
    flush()
    const details = screen.getByTestId("blocked-side-effects-details")
    expect(details).toHaveTextContent("send_email")
    expect(details).toHaveTextContent("delete_event")
    expect(details).toHaveTextContent("post_message")
  })
})

describe("parseBlockedSideEffectToolResult", () => {
  it("parses backend read-only side-effect guard JSON payloads and wrapped results", () => {
    const raw = JSON.stringify({
      blocked: true,
      guard: "read_only_side_effect_guard",
      tool_name: "send_email",
      reason: "read_only_question",
      note: "Not executed: send_email was blocked because the user only asked a read-only question.",
    })
    expect(parseBlockedSideEffectToolResult(raw)).toEqual({
      toolName: "send_email",
      reason: "read_only_question",
      note: "Not executed: send_email was blocked because the user only asked a read-only question.",
    })

    expect(parseBlockedSideEffectToolResult({ result: raw })).toEqual({
      toolName: "send_email",
      reason: "read_only_question",
      note: "Not executed: send_email was blocked because the user only asked a read-only question.",
    })
  })

  it("ignores normal or unrelated tool payloads", () => {
    expect(parseBlockedSideEffectToolResult(undefined)).toBeUndefined()
    expect(parseBlockedSideEffectToolResult("")).toBeUndefined()
    expect(parseBlockedSideEffectToolResult("plain text")).toBeUndefined()
    expect(
      parseBlockedSideEffectToolResult('{"blocked":true,"guard":"other"}')
    ).toBeUndefined()
    expect(parseBlockedSideEffectToolResult('{"sent":true}')).toBeUndefined()
  })
})
