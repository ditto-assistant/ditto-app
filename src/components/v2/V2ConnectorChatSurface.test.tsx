/**
 * Silent-Ditto composer routing on the native connector chat surface.
 *
 * The load-bearing assertions: a Ditto-mode send must NEVER reach the
 * platform send path (and vice versa), the @ditto prefix switches the mode
 * live and is stripped from what Ditto receives, and a read-only connection
 * defaults the composer to Ditto with the Thread toggle disabled-with-hint.
 */

import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import type { ConnectorPrivateExchange } from "@/lib/connectorChat"
import V2ConnectorChatSurface from "./V2ConnectorChatSurface"

const mocks = vi.hoisted(() => ({
  threadSend: vi.fn(),
  dittoSend: vi.fn(),
  connection: {
    id: "conn-1",
    provider: "telegram",
    status: "active",
    capabilities: { canSend: true, sendHint: "", sendMode: "user" },
  } as Record<string, unknown>,
  exchanges: [] as ConnectorPrivateExchange[],
}))

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorMessages: () => ({
    messages: () => [
      {
        id: "m1",
        messageId: "p1",
        senderId: "U1",
        senderName: "Maya Chen",
        text: "who owns the status page?",
        sentAt: "2026-08-29T09:00:00Z",
        isFromSelf: false,
        attachments: [],
      },
    ],
    hasMore: () => false,
    fetchOlder: () => Promise.resolve(),
    isFetchingOlder: () => false,
    isPending: () => false,
    isError: () => false,
    decision: () => "native" as const,
    send: mocks.threadSend,
    isSending: () => false,
  }),
  useConnectorConnections: () => ({
    isPending: false,
    data: [mocks.connection],
  }),
  useConnectorAutoSync: () => {},
}))

vi.mock("@/hooks/useConnectorDittoChat", () => ({
  useConnectorDittoChat: () => ({
    exchanges: () => mocks.exchanges,
    pendingExchange: () => null,
    send: mocks.dittoSend,
    isSending: () => false,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span data-testid="connector-logo" />,
}))

vi.mock("@/components/v2/V2Brand", () => ({
  V2Glyph: () => <svg data-testid="ditto-glyph" />,
  V2Icon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children?: string }) => <div>{props.children}</div>,
}))

let sessionSeq = 0
const session = (overrides: Partial<Session> = {}): Session => ({
  // Unique per test: the surface persists the chosen mode per session id in a
  // module-level map for the app session, and tests must not share it.
  id: `external:telegram-test-${++sessionSeq}`,
  type: "external",
  title: "Aurora Launch Crew",
  status: "active",
  pinned: false,
  metadata: {
    source: "telegram",
    provider: "telegram",
    logoKey: "telegram",
    connector: "Telegram",
    chat: "Aurora Launch Crew",
  },
  createdAt: "2026-08-29T08:00:00Z",
  updatedAt: "2026-08-29T09:00:00Z",
  ...overrides,
})

const field = () =>
  screen.getByRole("textbox") as unknown as HTMLTextAreaElement

const composer = () => screen.getByTestId("v2-connector-composer")

const type = (value: string) => {
  fireEvent.input(field(), { target: { value } })
}

const submitViaEnter = () => {
  fireEvent.keyDown(field(), { key: "Enter" })
}

beforeEach(() => {
  mocks.threadSend.mockClear()
  mocks.dittoSend.mockClear()
  mocks.connection.capabilities = {
    canSend: true,
    sendHint: "",
    sendMode: "user",
  }
  mocks.exchanges = []
})

describe("V2ConnectorChatSurface silent Ditto mode", () => {
  it("defaults to Thread mode and routes sends ONLY to the platform", () => {
    render(() => <V2ConnectorChatSurface session={session()} />)
    expect(composer().getAttribute("data-mode")).toBe("thread")
    type("shipping now")
    submitViaEnter()
    expect(mocks.threadSend).toHaveBeenCalledWith("shipping now")
    expect(mocks.dittoSend).not.toHaveBeenCalled()
  })

  it("the toggle switches to Ditto mode and routes ONLY to Ditto", () => {
    render(() => <V2ConnectorChatSurface session={session()} />)
    fireEvent.click(screen.getByTestId("composer-mode-ditto"))
    expect(composer().getAttribute("data-mode")).toBe("ditto")
    expect(screen.getByTestId("private-mode-note").textContent).toContain(
      "Aurora Launch Crew"
    )
    type("what did we decide?")
    submitViaEnter()
    expect(mocks.dittoSend).toHaveBeenCalledWith("what did we decide?")
    expect(mocks.threadSend).not.toHaveBeenCalled()
  })

  it("an @Ditto prefix switches the mode LIVE and is stripped on send", () => {
    render(() => <V2ConnectorChatSurface session={session()} />)
    expect(composer().getAttribute("data-mode")).toBe("thread")
    type("@Ditto what did we decide?")
    expect(composer().getAttribute("data-mode")).toBe("ditto")
    submitViaEnter()
    expect(mocks.dittoSend).toHaveBeenCalledWith("what did we decide?")
    expect(mocks.threadSend).not.toHaveBeenCalled()
  })

  it("deleting the @ditto prefix reverts to the previous mode", () => {
    render(() => <V2ConnectorChatSurface session={session()} />)
    type("@ditto hm")
    expect(composer().getAttribute("data-mode")).toBe("ditto")
    type("hm actually")
    expect(composer().getAttribute("data-mode")).toBe("thread")
  })

  it("a read-only connection defaults to Ditto with Thread disabled-with-hint", () => {
    mocks.connection.capabilities = {
      canSend: false,
      sendHint: "Reconnect Slack to enable sending",
      sendMode: "read_only",
    }
    render(() => <V2ConnectorChatSurface session={session()} />)
    expect(composer().getAttribute("data-mode")).toBe("ditto")
    const threadToggle = screen.getByTestId(
      "composer-mode-thread"
    ) as unknown as HTMLButtonElement
    expect(threadToggle.disabled).toBe(true)
    expect(threadToggle.title).toBe("Reconnect Slack to enable sending")
    type("summarize this thread")
    submitViaEnter()
    expect(mocks.dittoSend).toHaveBeenCalledWith("summarize this thread")
    expect(mocks.threadSend).not.toHaveBeenCalled()
  })

  it("renders stored private exchanges as segregated private-rail cards", () => {
    mocks.exchanges = [
      {
        id: "e1",
        prompt: "Summarize where launch prep stands",
        response: "Launch prep is on track.",
        sentAt: new Date("2026-08-29T10:00:00Z"),
      },
    ]
    render(() => <V2ConnectorChatSurface session={session()} />)
    const card = screen.getByTestId("private-exchange")
    expect(card.textContent).toContain("Private · Ditto")
    expect(card.textContent).toContain("Summarize where launch prep stands")
    expect(card.textContent).toContain("Launch prep is on track.")
    // The platform message renders outside the card, never inside it.
    expect(card.textContent).not.toContain("who owns the status page?")
  })
})
