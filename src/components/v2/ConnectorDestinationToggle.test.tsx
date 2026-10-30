import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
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
      name: "Ask Ditto privately",
    })
    expect(privateReply).toHaveTextContent("Ask Ditto privately")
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

    flush()
    setPrivateMode(true)
    flush()
    expect(
      screen.queryByRole("button", { name: "Reply in Telegram" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Reply in Discord" })
    ).toHaveAttribute("aria-pressed", "false")
    expect(
      screen.getByRole("button", { name: "Ask Ditto privately" })
    ).toHaveAttribute("aria-pressed", "true")

    setActiveSession(session({ provider: "unknown" }))

    flush()
    setPrivateMode(false)
    flush()
    expect(
      screen.getByRole("button", { name: "Reply to chat" })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.getByRole("button", { name: "Ask Ditto privately" })
    ).toHaveAttribute("aria-pressed", "false")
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

    screen.getByRole("button", { name: "Ask Ditto privately" }).click()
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
      name: "Ask Ditto privately",
    })
    expect(privateReply).toBeEnabled()
    privateReply.click()
    flush()
    expect(onDitto).toHaveBeenCalledOnce()
    expect(privateReply).toHaveAttribute("aria-pressed", "true")
    expect(reply).toBeDisabled()
    reply.click()
    expect(onThread).not.toHaveBeenCalled()
  })
})
