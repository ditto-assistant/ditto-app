import { render } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import ConnectorTranscript from "./ConnectorTranscript"

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children?: string }) => <span>{props.children}</span>,
}))

// Verbatim from a real ingested #frontend memory.
const SLACK = [
  "Seby Rubino: <@U0AV3JCSKGX> do you have a link for the front end?",
  "Alan: <https://ditto-app-dev--pr2177.web.app/|the preview>",
  "Omar Barazanji: It needs the V2 url tag",
  "Omar Barazanji: It's still very much WIP.",
].join("\n")

describe("ConnectorTranscript", () => {
  it("renders one bubble per message instead of a single blob", () => {
    const { container } = render(() => (
      <ConnectorTranscript content={SLACK} platform="slack" />
    ))
    expect(container.querySelectorAll(".connector-bubble")).toHaveLength(4)
  })

  it("labels the transcript with its platform and channel", () => {
    const { container } = render(() => (
      <ConnectorTranscript
        content={SLACK}
        platform="slack"
        channel="#frontend"
      />
    ))
    const log = container.querySelector(".connector-transcript")
    expect(log?.getAttribute("aria-label")).toBe(
      "Slack conversation in #frontend"
    )
    expect(log?.getAttribute("data-platform")).toBe("slack")
  })

  it("shows a speaker name once per run and suppresses it on continuations", () => {
    const { container } = render(() => (
      <ConnectorTranscript content={SLACK} platform="slack" />
    ))
    const names = Array.from(
      container.querySelectorAll(".connector-speaker")
    ).map((n) => n.textContent)
    // Omar speaks twice in a row but is named once.
    expect(names).toEqual(["Seby Rubino", "Alan", "Omar Barazanji"])
    expect(container.querySelectorAll(".is-continuation")).toHaveLength(1)
  })

  it("keeps attribution available to screen readers on continuations", () => {
    const { container } = render(() => (
      <ConnectorTranscript content={SLACK} platform="slack" />
    ))
    const srNames = Array.from(container.querySelectorAll(".sr-only")).map(
      (n) => n.textContent
    )
    expect(srNames).toHaveLength(4)
    expect(srNames[3]).toBe("Omar Barazanji: ")
  })

  it("right-aligns the reading user's own messages", () => {
    const { container } = render(() => (
      <ConnectorTranscript
        content={SLACK}
        platform="telegram"
        ownerName="Omar Barazanji"
      />
    ))
    expect(container.querySelectorAll(".is-own")).toHaveLength(2)
  })

  it("matches an own message when the profile name is a prefix of the platform name", () => {
    const { container } = render(() => (
      <ConnectorTranscript
        content={"Omar Barazanji: hi\nAlan: hello"}
        platform="telegram"
        ownerName="Omar"
      />
    ))
    expect(container.querySelectorAll(".is-own")).toHaveLength(1)
  })

  it("treats nobody as the owner when no name is supplied", () => {
    const { container } = render(() => (
      <ConnectorTranscript content={SLACK} platform="telegram" />
    ))
    expect(container.querySelectorAll(".is-own")).toHaveLength(0)
  })

  it("does not mistake a different person for the owner", () => {
    const { container } = render(() => (
      <ConnectorTranscript
        content={"Alan: hello\nAlex: hi"}
        platform="telegram"
        ownerName="Alan"
      />
    ))
    expect(container.querySelectorAll(".is-own")).toHaveLength(1)
  })

  it("falls back to plain markdown when there is nothing to parse", () => {
    const { container } = render(() => (
      <ConnectorTranscript content="" platform="slack" />
    ))
    expect(container.querySelectorAll(".connector-transcript")).toHaveLength(0)
  })
})
