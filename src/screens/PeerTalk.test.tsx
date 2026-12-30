/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError } from "@/types/errors"
import PeerTalk from "./PeerTalk"

const price = (credits: number, label: string) => ({
  fee_credits: credits,
  fee_usd: "",
  fee_label: label,
})

const agent = () => ({
  handle: "@peyton",
  username: "peyton",
  address: "agent_main",
  name: "Travel agent",
  description: "Plans trips.",
  own: false,
  price: { ...price(1_000_000, "1,000,000 credits (≈ $0.001)"), via: "public" },
  turn_deposit: price(50_000_000, "50,000,000 credits (≈ $0.05)"),
  shared_note: "",
  owner_account_answers: false,
})

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  params: { handle: "@peyton" } as { handle: string; address?: string },
  agentQuery: {
    data: undefined as unknown,
    isSuccess: false,
    isRefetchError: false,
    isError: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
  messagesQuery: {
    data: { messages: [] as unknown[] },
    isSuccess: true,
    isRefetchError: false,
  },
  mutate: vi.fn(),
  resume: vi.fn(),
  agentArgs: [] as string[],
}))

vi.mock("@solidjs/router", () => ({
  useParams: () => mocks.params,
  useNavigate: () => mocks.navigate,
}))

const publication = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useAgentPublish", () => ({ useAgentPublish: publication }))

vi.mock("@/hooks/usePeerTalk", () => ({
  usePeerTalkAgent: (handle: () => string, address: () => string) => {
    mocks.agentArgs = [handle(), address()]
    return mocks.agentQuery
  },
  usePeerTalkMessages: () => ({
    query: mocks.messagesQuery,
    resume: mocks.resume,
  }),
  useSendPeerTalkMessage: () => ({ mutate: mocks.mutate }),
}))

// The shared chat row needs the whole app's providers; the page's contract
// is which rows it hands it, so record those.
const chatRows = vi.hoisted(
  () =>
    [] as {
      content?: string
      isUser: boolean
      isOptimistic?: boolean
      respondingAgent?: { id: string; name: string } | null
    }[]
)
vi.mock("@/components/chat-message/ChatMessage", () => ({
  default: (props: {
    content?: string
    isUser: boolean
    isOptimistic?: boolean
    respondingAgent?: { id: string; name: string } | null
  }) => {
    chatRows.push(props)
    return (
      <div
        data-testid="chat-message"
        data-user={props.isUser ? "true" : "false"}
      >
        {props.content}
      </div>
    )
  },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/hooks/useUserAvatar", () => ({ useUserAvatar: () => () => null }))

const notifyError = vi.hoisted(() => vi.fn())
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  notifyError,
}))

function loaded(overrides: Record<string, unknown> = {}) {
  mocks.agentQuery.data = { agent: { ...agent(), ...overrides } }
  mocks.agentQuery.isSuccess = true
  mocks.agentQuery.isError = false
  mocks.agentQuery.error = null
}

const sentMessage = (status: string) => ({
  message_id: `m-${status}`,
  thread_id: "t",
  direction: "sent",
  status,
  body: "hello",
  sent_at: new Date(),
  from: { handle: "@me", address: "app", name: "Me", kind: "person" },
  to: { handle: "@peyton", address: "agent_main", name: "T", kind: "agent" },
  fee_credits: 1_000_000,
})

beforeEach(() => {
  // The shared ChatScroller watches its content's size.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  mocks.params = { handle: "@peyton" }
  mocks.agentQuery.data = undefined
  mocks.agentQuery.isSuccess = false
  mocks.agentQuery.isError = false
  mocks.agentQuery.error = null
  mocks.messagesQuery.data = { messages: [] }
  mocks.mutate.mockReset()
  mocks.navigate.mockReset()
  notifyError.mockReset()
  chatRows.length = 0
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function type(text: string) {
  const input = screen.getByPlaceholderText("Write a message")
  fireEvent.input(input, { target: { value: text } })
  flush()
}

describe("PeerTalk", () => {
  it("opens agent_main when the link names no agent", () => {
    loaded()
    render(() => <PeerTalk />)
    expect(mocks.agentArgs).toEqual(["@peyton", "agent_main"])
  })

  it("shows the agent, its owner, the price and the held deposit before a send", () => {
    loaded()
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByRole("heading", { name: "Travel agent" })).toBeTruthy()
    expect(screen.getByTestId("peer-talk-owner").textContent).toBe("@peyton")
    expect(screen.getByText("Plans trips.")).toBeTruthy()
    const priceText = screen.getByTestId("peer-talk-price").textContent ?? ""
    expect(priceText).toContain("1,000,000 credits (≈ $0.001) per message")
    expect(priceText).toContain("50,000,000 credits (≈ $0.05)")
    expect(priceText).toContain("held while it answers")
    expect(screen.queryByTestId("peer-talk-shared-note")).toBeNull()
  })

  it("says before the first message when the owner's AI account answers", () => {
    loaded({ owner_account_answers: true })
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByRole("note").textContent).toBe(
      "Your messages to this agent can be processed with the owner's AI account. Its privacy settings then apply."
    )
  })

  it("leaves the notice out for Ditto's access and for the owner", () => {
    loaded()
    const first = render(() => <PeerTalk />)
    flush()
    expect(screen.queryByTestId("owner-account-notice")).toBeNull()
    first.unmount()
    publication.mockReturnValue({ isSuccess: true, data: undefined })
    loaded({
      own: true,
      owner_account_answers: true,
      price: { ...price(0, "0 credits"), via: "own" },
    })
    render(() => <PeerTalk />)
    flush()
    expect(screen.queryByTestId("owner-account-notice")).toBeNull()
  })

  it("separates the owner's exemption from the public five-credit fee", () => {
    publication.mockImplementationOnce((id: () => string) => {
      expect(id()).toBe("123")
      return {
        isSuccess: true,
        data: {
          available: true,
          settings: {
            public: true,
            public_fee: price(5, "5 credits (≈ $0.000000005)"),
          },
        },
      }
    })
    loaded({
      own: true,
      address: "agent_123",
      handle: "agent_123",
      price: { ...price(0, "Free"), via: "own" },
      turn_deposit: price(0, "Free"),
      shared_note: "Public guidance",
    })
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByTestId("peer-talk-owner").textContent).toBe("Your agent")
    const text = screen.getByTestId("peer-talk-price").textContent
    expect(text).toContain("As the owner, you pay no message fee.")
    expect(text).toContain(
      "Public rate: 5 credits (≈ $0.000000005) per message."
    )
    expect(screen.getByTestId("peer-talk-shared-note").textContent).toContain(
      "What you chose to share"
    )
  })

  it("does not invent a public rate when owner settings are unavailable", () => {
    publication.mockReturnValueOnce({
      isError: true,
      isSuccess: false,
      isRefetchError: false,
    })
    loaded({
      own: true,
      price: { ...price(0, "Free"), via: "own" },
      turn_deposit: price(0, "Free"),
    })
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByTestId("peer-talk-price").textContent).toContain(
      "Couldn’t load the public rate."
    )
    expect(screen.getByTestId("peer-talk-price").textContent).not.toContain(
      "Public rate"
    )
    expect(screen.getByTestId("peer-talk-price").textContent).toContain(
      "As the owner, you pay no message fee."
    )
  })

  it("identifies friend pricing without asking for owner settings", () => {
    publication.mockClear()
    loaded({ price: { ...price(0, "Free"), via: "friend" } })
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByTestId("peer-talk-price").textContent).toContain(
      "Friend rate"
    )
    expect(publication).not.toHaveBeenCalled()
  })

  it("shows what the owner chose to share when there is a note", () => {
    loaded({ shared_note: "Only my public travel plans." })
    render(() => <PeerTalk />)
    flush()
    const note = screen.getByTestId("peer-talk-shared-note")
    expect(note.textContent).toContain("What @peyton chose to share")
    expect(note.textContent).toContain("Only my public travel plans.")
  })

  it("says the agent isn't available on a 404, whatever the reason", () => {
    mocks.agentQuery.isError = true
    mocks.agentQuery.error = new DittoBackendError({
      status: 404,
      message: "agent is private",
      code: "peer_agent_not_found",
    })
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByText("This agent isn't available")).toBeTruthy()
    expect(document.body.textContent).toContain(
      "Public agents require paid messaging"
    )
    expect(document.body.textContent).not.toMatch(/private/i)
    expect(screen.queryByPlaceholderText("Write a message")).toBeNull()
  })

  it("says the agent isn't available when the link has no username", () => {
    // The lookup is disabled for an empty username, so it never errors.
    mocks.params = { handle: "@" }
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByText("This agent isn't available")).toBeTruthy()
    expect(screen.queryByText("Opening the agent…")).toBeNull()
    expect(document.body.textContent).not.toContain("paid messaging")
    expect(document.body.textContent).toContain("Check the link")
  })

  it("shows the answering state while the last sent message is open", () => {
    loaded()
    mocks.messagesQuery.data = { messages: [sentMessage("agent_answering")] }
    render(() => <PeerTalk />)
    flush()
    expect(screen.getByTestId("peer-talk-answering").textContent).toContain(
      "Travel agent is answering"
    )
  })

  it("renders the conversation with the shared chat rows", () => {
    loaded()
    mocks.messagesQuery.data = {
      messages: [
        sentMessage("delivered"),
        {
          ...sentMessage("delivered"),
          message_id: "m-answer",
          direction: "received",
          body: "**Hi** there",
        },
      ],
    }
    render(() => <PeerTalk />)
    flush()
    const rows = screen.getAllByTestId("chat-message")
    expect(rows.map((row) => row.dataset.user)).toEqual(["true", "false"])
    expect(rows[1]!.textContent).toBe("**Hi** there")
    // The agent's rows carry its own name, not the viewer's agent.
    expect(chatRows.at(-1)?.respondingAgent).toEqual({
      id: "agent_main",
      name: "Travel agent",
    })
    // No bespoke send hint: the composer is the shared one.
    expect(screen.queryByText(/Enter sends/)).toBeNull()
  })

  it("offers Add credits on peer_insufficient_credits and keeps the id for the retry", async () => {
    loaded()
    const ids = ["id-1", "id-2"]
    const uuid = vi
      .spyOn(crypto, "randomUUID")
      .mockImplementation(
        () => ids.shift() as ReturnType<typeof crypto.randomUUID>
      )
    mocks.mutate.mockRejectedValue(
      new DittoBackendError({
        status: 402,
        message: "not enough",
        code: "peer_insufficient_credits",
        action: "add_credits",
      })
    )
    render(() => <PeerTalk />)
    flush()
    type("hello there")
    fireEvent.click(screen.getByTestId("peer-talk-send"))
    await waitFor(() => {
      flush()
      expect(screen.getByTestId("peer-talk-problem")).toBeTruthy()
    })
    expect(notifyError).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Add credits" }))
    expect(mocks.navigate).toHaveBeenCalledWith("/settings/usage")

    // A retry of the same text reuses its client_message_id.
    mocks.mutate.mockResolvedValueOnce(sentMessage("delivered"))
    fireEvent.click(screen.getByTestId("peer-talk-send"))
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(2))
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({
      body: "hello there",
      clientMessageID: "id-1",
      maxFeeCredits: 1_000_000,
    })
    expect(mocks.mutate.mock.calls[1]![0]).toEqual({
      body: "hello there",
      clientMessageID: "id-1",
      maxFeeCredits: 1_000_000,
    })
    uuid.mockRestore()
  })

  it("shows the new price after peer_fee_changed and sends only at that price", async () => {
    loaded()
    const refetch = vi
      .spyOn(mocks.agentQuery, "refetch")
      .mockImplementation(async () => {})
    mocks.mutate.mockRejectedValueOnce(
      new DittoBackendError({
        status: 409,
        message: "went up",
        code: "peer_fee_changed",
        action: "retry",
      })
    )
    render(() => <PeerTalk />)
    flush()
    type("hello there")
    fireEvent.click(screen.getByTestId("peer-talk-send"))
    await waitFor(() => {
      flush()
      expect(screen.getByTestId("peer-talk-problem").textContent).toContain(
        "price of this agent went up"
      )
    })
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(notifyError).not.toHaveBeenCalled()
    refetch.mockRestore()
  })
})
