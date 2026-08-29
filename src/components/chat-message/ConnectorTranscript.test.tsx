import { render } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import ConnectorTranscript from "./ConnectorTranscript"

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children?: string }) => <span>{props.children}</span>,
}))

// Shaped like a real ingested Slack channel memory (fictional cast).
const SLACK = [
  "Priya Raman: <@U0AV3JCSKGX> do you have a link for the launch page?",
  "Marcus Webb: <https://aurora-launch--pr42.web.app/|the preview>",
  "Jordan Avery: It needs the launch-week banner variant",
  "Jordan Avery: It's still very much WIP.",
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
    // Jordan speaks twice in a row but is named once.
    expect(names).toEqual(["Priya Raman", "Marcus Webb", "Jordan Avery"])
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
    expect(srNames[3]).toBe("Jordan Avery: ")
  })

  it("right-aligns the reading user's own messages", () => {
    const { container } = render(() => (
      <ConnectorTranscript
        content={SLACK}
        platform="telegram"
        ownerName="Jordan Avery"
      />
    ))
    expect(container.querySelectorAll(".is-own")).toHaveLength(2)
  })

  it("matches an own message when the profile name is a prefix of the platform name", () => {
    const { container } = render(() => (
      <ConnectorTranscript
        content={"Jordan Avery: hi\nMarcus: hello"}
        platform="telegram"
        ownerName="Jordan"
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
        content={"Marcus: hello\nMarcy: hi"}
        platform="telegram"
        ownerName="Marcus"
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
