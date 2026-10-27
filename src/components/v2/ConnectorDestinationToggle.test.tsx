import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import ConnectorDestinationToggle from "./ConnectorDestinationToggle"

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span aria-hidden="true" />,
}))

vi.mock("@/components/v2/V2Brand", () => ({
  V2AppMark: () => <span aria-hidden="true" />,
}))

afterEach(cleanup)

function session(metadata?: Session["metadata"]): Session {
  return {
    id: "external:destination-test",
    type: "external",
    title: "Connected chat",
    status: "active",
    pinned: false,
    metadata,
    createdAt: "2026-09-23T00:00:00Z",
    updatedAt: "2026-09-23T00:00:00Z",
  }
}

describe("connected-chat destination toggle", () => {
  it.each([
    { metadata: { provider: "slack" }, label: "Reply in Slack" },
    { metadata: { provider: "telegram" }, label: "Reply in Telegram" },
    { metadata: { provider: "discord" }, label: "Reply in Discord" },
    { metadata: { provider: "whatsapp" }, label: "Reply in WhatsApp" },
    {
      metadata: { provider: "googlemessages", connector: "My phone" },
      label: "Reply in Google Messages",
    },
    {
      metadata: { provider: " SLACK ", connector: "Workspace label" },
      label: "Reply in Slack",
    },
    {
      metadata: { provider: "custom", connector: " Team chat " },
      label: "Reply in Team chat",
    },
    { metadata: { provider: "unknown" }, label: "Reply to chat" },
    { metadata: undefined, label: "Reply to chat" },
  ])("labels the provider destination as $label", ({ metadata, label }) => {
    render(() => <ConnectorDestinationToggle session={session(metadata)} />)

    expect(screen.getByRole("group", { name: "Send to" })).toBeVisible()
    const reply = screen.getByRole("button", { name: label })
    expect(reply).toHaveTextContent(label)
    expect(reply).toHaveAttribute("title", label)
    expect(reply).toHaveAttribute("aria-pressed", "true")
    const privateReply = screen.getByRole("button", {
      name: "Ask Ditto",
    })
    expect(privateReply).toHaveTextContent("Ask Ditto")
    expect(privateReply).toHaveAttribute("aria-pressed", "false")
  })

  it("updates labels and the selected destination when props change", () => {
    const [activeSession, setActiveSession] = createSignal(
      session({ provider: "telegram" })
    )
    const [privateMode, setPrivateMode] = createSignal(false)
    render(() => (
      <ConnectorDestinationToggle
        session={activeSession()}
        privateMode={privateMode()}
      />
    ))

    setActiveSession(session({ provider: "discord" }))
    setPrivateMode(true)
    expect(
      screen.queryByRole("button", { name: "Reply in Telegram" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Reply in Discord" })
    ).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Ask Ditto" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )

    setActiveSession(session({ provider: "unknown" }))
    setPrivateMode(false)
    expect(
      screen.getByRole("button", { name: "Reply to chat" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Ask Ditto" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
  })

  it("keeps the actual recipient and audience cue in sync without replacing the control", () => {
    const [activeSession, setActiveSession] = createSignal({
      ...session({ provider: "telegram" }),
      title: "Aurora Launch Crew",
    })
    const [privateMode, setPrivateMode] = createSignal(false)
    render(() => (
      <ConnectorDestinationToggle
        session={activeSession()}
        privateMode={privateMode()}
        onDitto={() => setPrivateMode(true)}
        onThread={() => setPrivateMode(false)}
      />
    ))
    const cue = screen.getByRole("status")
    const destinations = screen.getByRole("group", { name: "Send to" })
    expect(destinations).toHaveAttribute("aria-describedby", cue.id)
    expect(cue).toHaveTextContent("To: Aurora Launch Crew")
    expect(cue).toHaveTextContent("Visible to participants in this chat.")

    screen.getByRole("button", { name: /^Ask Ditto$/ }).click()
    expect(screen.getByRole("status")).toBe(cue)
    expect(cue).toHaveTextContent("Context: Aurora Launch Crew")
    expect(cue).toHaveTextContent("Not posted to this chat.")
    expect(cue).not.toHaveTextContent("Visible to participants")
    // The boundary is provider posting, not who can access the active Space.
    expect(cue).not.toHaveTextContent(/only you|private|no one else/i)

    setActiveSession({
      ...session({ provider: "slack" }),
      title: "Release room",
    })
    expect(cue).toHaveTextContent("Context: Release room")
    expect(cue).not.toHaveTextContent("Aurora Launch Crew")
    screen.getByRole("button", { name: "Reply in Slack" }).click()
    expect(cue).toHaveTextContent("To: Release room")
    expect(cue).toHaveTextContent("Visible to participants in this chat.")
    expect(cue).not.toHaveTextContent("Not posted")
  })

  it("uses a truthful fallback when the connected conversation has no title", () => {
    render(() => (
      <ConnectorDestinationToggle
        session={{ ...session(), title: "   " }}
        privateMode
      />
    ))
    expect(screen.getByRole("status")).toHaveTextContent("Context: This chat")
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not posted to this chat."
    )
  })

  it("calls only the chosen destination handler and focuses provider reply", () => {
    const onThread = vi.fn()
    const onDitto = vi.fn()
    render(() => (
      <ConnectorDestinationToggle
        session={session({ provider: "telegram" })}
        onThread={onThread}
        onDitto={onDitto}
      />
    ))

    screen.getByRole("button", { name: "Ask Ditto" }).click()
    expect(onDitto).toHaveBeenCalledOnce()
    expect(onThread).not.toHaveBeenCalled()

    const reply = screen.getByRole("button", { name: "Reply in Telegram" })
    reply.click()
    expect(onThread).toHaveBeenCalledOnce()
    expect(onDitto).toHaveBeenCalledOnce()
    expect(reply).toHaveFocus()
  })

  it("keeps unavailable provider replies disabled across destination changes", () => {
    const [privateMode, setPrivateMode] = createSignal(false)
    const onThread = vi.fn()
    const onDitto = vi.fn(() => setPrivateMode(true))
    render(() => (
      <ConnectorDestinationToggle
        session={session({ provider: "slack" })}
        privateMode={privateMode()}
        threadDisabled
        threadHint="Slack replies are unavailable"
        onThread={onThread}
        onDitto={onDitto}
      />
    ))

    const reply = screen.getByRole("button", { name: "Reply in Slack" })
    expect(reply).toBeDisabled()
    expect(reply).toHaveAttribute("title", "Slack replies are unavailable")
    reply.click()
    expect(onThread).not.toHaveBeenCalled()

    const privateReply = screen.getByRole("button", {
      name: "Ask Ditto",
    })
    expect(privateReply).toBeEnabled()
    privateReply.click()
    expect(onDitto).toHaveBeenCalledOnce()
    expect(privateReply).toHaveAttribute("aria-pressed", "true")
    expect(reply).toBeDisabled()
    reply.click()
    expect(onThread).not.toHaveBeenCalled()
  })
})
