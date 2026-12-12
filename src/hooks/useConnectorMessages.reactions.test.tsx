/**
 * Reactions through the real useConnectorMessages hook, with the API mocked:
 * what the user sees while a reaction request is in flight and after the
 * provider answers. Each case compares the pills drawn with the pills the
 * provider holds. The cases come from the TanStack Oracles pilot (DITTO-3874).
 */
import { renderHook, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, snapshot } from "solid-js"
import type { JSX } from "@solidjs/web"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ConnectorMessage, ConnectorReaction } from "@/api/connectors"

const mocks = vi.hoisted(() => ({
  currentUID: "u1",
  sendConnectorMessage: vi.fn(),
  listConnectorMessages: vi.fn(),
  reactToConnectorMessage: vi.fn(),
  editConnectorMessage: vi.fn(),
  listConnectorReactionOptions: vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve({ ok: { reactions: [], customAllowed: false } })
  ),
  listConnectorParticipants: vi.fn<() => Promise<unknown>>(() =>
    Promise.resolve({ ok: [] })
  ),
  syncConnection: vi.fn(),
  loadGroupMePage: vi.fn(),
}))

vi.mock("@/api/connectors", () => ({
  ConnectionListSchema: {},
  listConnectorMessages: mocks.listConnectorMessages,
  sendConnectorMessage: mocks.sendConnectorMessage,
  reactToConnectorMessage: mocks.reactToConnectorMessage,
  editConnectorMessage: mocks.editConnectorMessage,
  listConnectorReactionOptions: mocks.listConnectorReactionOptions,
  listConnectorParticipants: mocks.listConnectorParticipants,
  syncConnection: mocks.syncConnection,
  loadGroupMePage: mocks.loadGroupMePage,
}))

const auth = vi.hoisted(() => ({ principal: { uid: "u1" } }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      if (auth.principal.uid !== mocks.currentUID)
        auth.principal = { uid: mocks.currentUID }
      return auth.principal
    },
  }),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isPending: true, data: undefined }),
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn() },
}))

import { useConnectorMessages } from "./useConnectorMessages"
import { resetConnectorReactionReconciliationForTests } from "@/lib/connectorReactionReconciliation"

const PARTY = "discord:party:123456789012345678"
const thumbs = (count: number, byMe: boolean): ConnectorReaction => ({
  emoji: "👍",
  customEmojiId: "",
  count,
  byMe,
})
const heart = (count: number, byMe: boolean): ConnectorReaction => ({
  emoji: "❤️",
  customEmojiId: "",
  count,
  byMe,
})
const party = (count: number, byMe: boolean): ConnectorReaction => ({
  emoji: ":party:",
  customEmojiId: PARTY,
  count,
  byMe,
})

const row = (reactions: ConnectorReaction[]): ConnectorMessage => ({
  id: "row-1",
  messageId: "500",
  clientActionId: "",
  senderId: "u2",
  senderName: "Maya",
  senderAvatarUrl: "",
  text: "Ship it",
  sentAt: new Date().toISOString(),
  editedAt: "",
  replyToMessageId: "",
  reactions,
  isFromSelf: false,
  attachments: [],
})

// What the pills draw: identity, custom or text, count, mine. Order is not
// compared.
const pills = (reactions: readonly ConnectorReaction[]) =>
  snapshot(reactions)
    .map(
      (r) =>
        `${r.customEmojiId || r.emoji}|${r.customEmojiId ? "custom" : "text"}|${r.count}|${r.byMe ? "mine" : "theirs"}`
    )
    .sort()

describe("useConnectorMessages reactions on Discord, where a tap toggles one of several (DITTO-3892)", () => {
  let queryClient: QueryClient
  let server: ConnectorReaction[]
  let replies: Array<(value: unknown) => void>

  beforeEach(() => {
    vi.spyOn(console, "debug").mockImplementation(() => {})
    mocks.currentUID = "u1"
    resetConnectorReactionReconciliationForTests()
    server = []
    replies = []
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    mocks.listConnectorMessages.mockImplementation(() =>
      Promise.resolve({
        ok: { messages: [row(server)], hasMore: false, nextCursor: "" },
      })
    )
    mocks.reactToConnectorMessage.mockImplementation(
      () => new Promise((resolve) => replies.push(resolve))
    )
  })

  const mount = async () => {
    const wrapper = (props: { children: JSX.Element }) => (
      <QueryClientProvider client={queryClient}>
        {props.children}
      </QueryClientProvider>
    )
    const [sessionID] = createSignal<string | null>(
      "external:discord-desktop:chan-1"
    )
    const { result } = renderHook(() => useConnectorMessages(sessionID), {
      wrapper,
    })
    await waitFor(() => expect(result.messages()).toHaveLength(1))
    return result
  }
  const shown = (result: Awaited<ReturnType<typeof mount>>) =>
    pills(result.messages()[0]!.reactions)

  it("removes your own reaction at once and keeps it removed when the provider answers", async () => {
    server = [thumbs(1, true)]
    const result = await mount()

    result.react("500", "👍", "toggle")
    flush()
    expect(shown(result)).toEqual([])
    await waitFor(() =>
      expect(mocks.reactToConnectorMessage).toHaveBeenCalledWith(
        "external:discord-desktop:chan-1",
        "500",
        "👍",
        expect.anything()
      )
    )

    server = []
    replies[0]!({ ok: row(server) })
    await queryClient.invalidateQueries()
    await waitFor(() => expect(shown(result)).toEqual(pills(server)))
  })

  it("keeps your first reaction when you add a second", async () => {
    server = [thumbs(1, true)]
    const result = await mount()

    result.react("500", "❤️", "toggle")
    flush()
    expect(shown(result)).toEqual(pills([thumbs(1, true), heart(1, true)]))

    server = [thumbs(1, true), heart(1, true)]
    await waitFor(() => expect(replies).toHaveLength(1))
    replies[0]!({ ok: row(server) })
    await queryClient.invalidateQueries()
    await waitFor(() => expect(shown(result)).toEqual(pills(server)))
  })

  it("draws a custom reaction as the custom emoji when you add it, and removes it when you tap it again", async () => {
    server = [party(1, false)]
    const result = await mount()

    result.react("500", PARTY, "toggle")
    flush()
    expect(shown(result)).toEqual(pills([party(2, true)]))
    server = [party(2, true)]
    await waitFor(() => expect(replies).toHaveLength(1))
    replies[0]!({ ok: row(server) })
    await waitFor(() => expect(shown(result)).toEqual(pills(server)))

    result.react("500", PARTY, "toggle")
    flush()
    expect(shown(result)).toEqual(pills([party(1, false)]))
    server = [party(1, false)]
    await waitFor(() => expect(replies).toHaveLength(2))
    replies[1]!({ ok: row(server) })
    await queryClient.invalidateQueries()
    await waitFor(() => expect(shown(result)).toEqual(pills(server)))
  })

  it("draws a custom reaction nobody gave as the custom emoji, not its key", async () => {
    server = []
    const result = await mount()

    result.react("500", PARTY, "toggle")
    flush()
    const drawn = snapshot(result.messages()[0]!.reactions)
    expect(drawn).toEqual([
      { emoji: ":party:", customEmojiId: PARTY, count: 1, byMe: true },
    ])
  })

  it("removes only your first reaction for an empty tap, as the provider does", async () => {
    server = [thumbs(2, true), heart(1, true)]
    const result = await mount()

    result.react("500", "", "toggle")
    flush()
    expect(shown(result)).toEqual(pills([thumbs(1, false), heart(1, true)]))
  })
})
