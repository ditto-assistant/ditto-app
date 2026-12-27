import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectorMessage } from "@/api/connectors"
import {
  ORIGINS_REFRESH_DELAY_MS,
  sendOriginTarget,
  useConnectorSendOrigins,
} from "./useConnectorSendOrigins"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: mocks.fetch,
}))

const message = (messageId: string, isFromSelf = true) =>
  ({
    id: messageId,
    messageId,
    isFromSelf,
    text: messageId,
  }) as ConnectorMessage
const origin = (name: string) => ({
  kind: "agent",
  name,
  agentId: "a",
  threadId: "t",
  kgId: "",
  authorization: "approved",
})
const LOCAL = "desktop-local:discord:acct:acct%2F1:998877"

describe("sendOriginTarget", () => {
  it("names a cloud chat by its session and a Desktop chat by its provider id", () => {
    expect(
      sendOriginTarget({
        id: "external:slack-1",
        metadata: { provider: "Slack" } as never,
      })
    ).toEqual({
      provider: "slack",
      conversation: "external:slack-1",
      messagePrefix: "",
    })
    expect(sendOriginTarget({ id: LOCAL, metadata: undefined })).toEqual({
      provider: "discord",
      conversation: "998877",
      messagePrefix: `${LOCAL}:message:`,
    })
    expect(
      sendOriginTarget({ id: "desktop-local:imessage:1", metadata: undefined })
    ).toBeNull()
    expect(sendOriginTarget({ id: "t-1", metadata: undefined })).toBeNull()
  })
})

describe("useConnectorSendOrigins", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
  afterEach(() => {
    vi.useRealTimers()
    mocks.fetch.mockReset()
  })

  function mount(id: string, initial: ConnectorMessage[]) {
    const [messages, setMessages] = createSignal(initial)
    const client = new QueryClient()
    const Probe = () => {
      const sentBy = useConnectorSendOrigins(
        () => ({ id, metadata: { provider: "slack" } as never }),
        messages
      )
      return (
        <output data-testid="names">
          {messages()
            .map((m) => sentBy(m)?.name ?? "-")
            .join(",")}
        </output>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))
    return setMessages
  }

  it("matches the owner's own Desktop messages by provider id", async () => {
    mocks.fetch.mockResolvedValue({ origins: { "1": origin("Scout") } })
    const prefix = `${LOCAL}:message:`
    mount(LOCAL, [
      message(`${prefix}1`),
      message(`${prefix}2`),
      message(`${prefix}1`, false),
    ])
    await waitFor(() =>
      expect(screen.getByTestId("names")).toHaveTextContent("Scout,-,-")
    )
    expect(mocks.fetch.mock.calls[0][0]).toBe(
      "/api/v5/users/owner/connector-threads/998877/send-origins?provider=discord"
    )
  })

  it("asks again shortly after a new message of the owner's arrives", async () => {
    mocks.fetch.mockResolvedValueOnce({ origins: { "1": origin("Scout") } })
    mocks.fetch.mockResolvedValue({
      origins: { "1": origin("Scout"), "2": origin("Pilot") },
    })
    const setMessages = mount("external:slack-1", [message("1")])
    await waitFor(() =>
      expect(screen.getByTestId("names")).toHaveTextContent("Scout")
    )
    setMessages([message("1"), message("peer", false)])
    flush()
    await vi.advanceTimersByTimeAsync(ORIGINS_REFRESH_DELAY_MS + 50)
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
    setMessages([message("1"), message("2")])
    flush()
    await vi.advanceTimersByTimeAsync(ORIGINS_REFRESH_DELAY_MS + 50)
    await waitFor(() =>
      expect(screen.getByTestId("names")).toHaveTextContent("Scout,Pilot")
    )
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
  })

  it("asks nothing for a chat the owner never wrote in, and tolerates an older backend", async () => {
    mount("external:slack-1", [message("1", false)])
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.fetch).not.toHaveBeenCalled()

    mocks.fetch.mockRejectedValue(new Error("404"))
    mount("external:slack-2", [message("1")])
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(50)
    expect(screen.getAllByTestId("names")[1]).toHaveTextContent("-")
  })
})
