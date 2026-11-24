import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LocalConversation } from "./local-chat-model"

const { mockConversations, openDm } = vi.hoisted(() => {
  const conversations: LocalConversation[] = [
    {
      id: "1000000001",
      title: "Maya Chen",
      kind: "direct",
      lastMessageId: "900",
      hasUnread: true,
      mentionCount: 1,
    },
    {
      id: "2000000001",
      title: "general",
      kind: "channel",
      guildId: "3000000001",
      guildName: "Ditto HQ",
      guildPosition: 1,
      categoryId: "4000000001",
      categoryName: "Engineering",
      categoryPosition: 1,
      position: 0,
    },
    {
      id: "2000000002",
      title: "desktop-discord-launch",
      kind: "thread",
      guildId: "3000000001",
      guildName: "Ditto HQ",
      parentId: "2000000001",
      parentName: "general",
      lastMessageId: "950",
    },
  ]
  const openDmMock = vi.fn().mockResolvedValue({
    id: "1000000099",
    title: "Sam Rivera",
    kind: "direct",
    participants: [
      { id: "55555555", displayName: "Sam Rivera", handle: "samr" },
    ],
  })
  return { mockConversations: conversations, openDm: openDmMock }
})

vi.hoisted(() => {
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
    channels: {
      channelStatus: vi.fn().mockResolvedValue({
        connected: true,
        configured: true,
        user: { id: "99999999", displayName: "Me", handle: "me" },
      }),
      channelConversations: vi.fn().mockResolvedValue(mockConversations),
      channelMessages: vi.fn().mockResolvedValue([]),
      channelLogin: vi.fn(),
      channelCancelLogin: vi.fn(),
      channelLogout: vi.fn(),
      channelSend: vi.fn(),
      channelFriends: vi
        .fn()
        .mockResolvedValue([
          { id: "55555555", displayName: "Sam Rivera", handle: "samr" },
        ]),
      channelOpenDm: openDm,
      channelAck: vi.fn().mockResolvedValue({ ok: true }),
      onChannelEvent: () => () => {},
    },
  }
})

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openChat: vi.fn(),
    openChatDirectory: vi.fn(),
    openLocalChat: vi.fn(),
  }),
}))

import { localSelection, refreshChannel } from "./local-chat-state"
import { LocalChatRows } from "./local-chats"

describe("Local Discord organized directory UI", () => {
  afterEach(() => {
    localStorage.clear()
  })

  it("renders DMs and collapsible Servers -> Categories -> Channels -> Threads and supports New DM", async () => {
    await refreshChannel("discord")
    const { getByLabelText, getByText, queryByText } = render(() => (
      <LocalChatRows provider="discord" />
    ))

    await waitFor(() => {
      expect(getByText("Maya Chen")).toBeTruthy()
      expect(getByText("Ditto HQ")).toBeTruthy()
    })

    // First server expands by default and displays category, channel, and nested thread.
    expect(getByText("Engineering")).toBeTruthy()
    expect(getByText("general")).toBeTruthy()
    expect(getByText("desktop-discord-launch")).toBeTruthy()

    // Clicking a server channel selects it in localSelection.
    await fireEvent.click(getByText("general"))
    expect(localSelection()?.conversation?.id).toBe("2000000001")

    // Search filters down to matching DM and hides non-matching server.
    const filter = getByLabelText(
      "Search Discord servers, channels, and DMs"
    ) as HTMLInputElement
    await fireEvent.input(filter, { target: { value: "Maya" } })
    expect(getByText("Maya Chen")).toBeTruthy()
    expect(queryByText("Ditto HQ")).toBeNull()

    // Clear filter and open a new DM from the friend picker.
    await fireEvent.input(filter, { target: { value: "" } })
    await fireEvent.click(getByLabelText("Start a Discord direct message"))
    await waitFor(() => {
      expect(getByText("Sam Rivera")).toBeTruthy()
    })
    await fireEvent.click(getByText("Sam Rivera"))
    await waitFor(() => {
      expect(openDm).toHaveBeenCalledWith("discord", "55555555", "99999999")
      expect(localSelection()?.conversation?.id).toBe("1000000099")
    })
  })
})
