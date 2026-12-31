import { cleanup, renderHook } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LauncherChats } from "../../desktop/launcher/model"
import type { Connection } from "@/api/connectors"
import type { Session } from "@/api/sessions"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => {
  // The list of local apps is read once, when their module loads.
  Object.assign(window, { dittoDesktop: { channels: {} } })
  return {
    send: vi.fn(),
    connections: [] as unknown[],
    kgID: "main",
  }
})
const [sessions, setSessions] = createSignal<Session[]>([])
const [searching, setSearching] = createSignal(false)
/** The pause before what was typed is searched for. */
const [typing, setTyping] = createSignal(false)
const [failed, setFailed] = createSignal(false)
const [user, setUser] = createSignal<{ uid: string } | null>(null)

vi.mock("@tanstack/solid-query", async (original) => ({
  ...(await original<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/api/connectors", async (original) => ({
  ...(await original<typeof import("@/api/connectors")>()),
  sendConnectorMessage: mocks.send,
}))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user }) }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
}))
vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: () => ({
    sessions: () => [],
    isPending: () => true,
    isFetching: () => false,
    isError: () => false,
    isSearchPending: () => false,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreadSearch: (query: () => string) => ({
    sessions,
    settledQuery: () => (typing() ? "" : query()),
    isPending: () => false,
    isFetching: searching,
    isError: failed,
  }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshSessionsKeepingDirectoryPages: vi.fn(),
}))
vi.mock("@/hooks/useConnectorMessages", () => ({
  connectorFailureDescription: () => "Slack said no.",
  useConnectorConnections: () => ({
    isPending: false,
    status: "success",
    dataUpdatedAt: 1,
    fetchStatus: "idle",
    data: mocks.connections,
  }),
}))

import {
  cloudLauncherChat,
  localLauncherChat,
  useLauncherChats,
} from "./launcherChats"
import type { LocalConversation, LocalStatus } from "./local-chat-model"
import { setChannels } from "./local-chat-state"

const t = ((text: string, values?: Record<string, string>) =>
  text.replace(/{{(\w+)}}/g, (_, key: string) => values?.[key] ?? "")) as never

const connection = (more: Partial<Connection> = {}) =>
  ({
    id: "c1",
    provider: "slack",
    displayName: "Dana",
    status: "active",
    capabilities: { canSend: true, sendHint: "" },
    ...more,
  }) as Connection
const session = (metadata: Session["metadata"], id = "s1") =>
  ({
    id,
    type: "external",
    title: "design",
    status: "active",
    createdAt: "",
    updatedAt: "2026-12-01T00:00:00Z",
    metadata,
  }) as Session
const row = (more: Partial<LocalConversation> = {}): LocalConversation => ({
  id: "r1",
  title: "Maya",
  kind: "direct",
  ...more,
})
const signedIn = (...ids: string[]): LocalStatus => ({
  connected: true,
  accounts: ids.map((id) => ({
    accountId: id,
    connected: true,
    user: { id, handle: id },
  })),
})

describe("cloudLauncherChat", () => {
  const slack = session({ provider: "slack", connectionId: "c1" })

  it("names the app and the account it sends from", () => {
    expect(cloudLauncherChat(slack, [connection()], "", t)).toMatchObject({
      id: "s1",
      app: { id: "slack", name: "Slack" },
      title: "design",
      sendsAs: "Sends as Dana",
      limits: { files: 10 },
    })
  })

  it("leaves out a chat its app can't send to", () => {
    const readOnly = connection({
      capabilities: { canSend: false, sendHint: "", sendMode: "read_only" },
    })
    expect(cloudLauncherChat(slack, [readOnly], "", t)).toBeNull()
    expect(cloudLauncherChat(slack, [], "", t)).toBeNull()
  })

  it("names no account when it can't tell which one", () => {
    const chat = cloudLauncherChat(
      session({ provider: "slack" }),
      [connection(), connection({ id: "c2", displayName: "Work" })],
      "",
      t
    )
    expect(chat?.sendsAs).toBe("Sends as you")
    const readOnly = connection({
      id: "c2",
      capabilities: { canSend: false, sendHint: "", sendMode: "read_only" },
    })
    const unknown = session({ provider: "slack" })
    expect(cloudLauncherChat(unknown, [connection(), readOnly], "", t)).toBe(
      null
    )
    expect(
      cloudLauncherChat(slack, [connection(), readOnly], "", t)
    ).not.toBeNull()
  })

  it("needs the computer a synced chat goes through", () => {
    const synced = session({
      provider: "discord",
      source: "desktop-local",
      desktopAccountId: "d1",
    })
    const via = (desktopAccounts: string[]) =>
      cloudLauncherChat(
        synced,
        [connection({ provider: "discord", desktopAccounts })],
        "",
        t
      )
    expect(via(["d2"])).toBeNull()
    expect(via(["d1"])).not.toBeNull()
  })
})

describe("localLauncherChat", () => {
  it("says which account sends, and never guesses between two", () => {
    expect(
      localLauncherChat("telegram", row(), signedIn("dana"), t)
    ).toMatchObject({
      sendsAs: "Sends as @dana from this computer",
      limits: { files: 0 },
    })
    const two = signedIn("dana", "work")
    expect(localLauncherChat("discord", row(), two, t)).toBeNull()
    expect(
      localLauncherChat("discord", row({ accountId: "work" }), two, t)
    ).toMatchObject({ sendsAs: "Sends as @work from this computer" })
  })

  it("leaves out chats that are read-only here", () => {
    const status = signedIn("dana")
    expect(localLauncherChat("slack", row(), status, t)).toBeNull()
    expect(
      localLauncherChat("imessage", row({ kind: "group" }), status, t)
    ).toBeNull()
    expect(
      localLauncherChat("telegram", row(), { connected: false }, t)
    ).toBeNull()
  })
})

describe("useLauncherChats", () => {
  const published = vi.fn(async (_chats: LauncherChats) => true)
  const channelSend = vi.fn(async () => ({}))
  const channelStatus = vi.fn(async () => signedIn("dana"))
  beforeEach(() => {
    localStorage.clear()
    setUser({ uid: "u" })
    setChannels({})
    mocks.connections = [connection()]
    mocks.kgID = "main"
    setSessions([session({ provider: "slack", connectionId: "c1" })])
    mocks.send.mockReset().mockResolvedValue({ ok: {} })
    published.mockClear()
    channelSend.mockReset().mockResolvedValue({})
    channelStatus.mockClear()
    window.dittoDesktop = {
      launcher: { chats: published },
      channels: {
        channelSend,
        channelStatus,
        channelConversations: async () => [row()],
        onChannelEvent: () => () => {},
      },
    } as unknown as Window["dittoDesktop"]
  })
  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const titles = () =>
    published.mock.lastCall?.[0].chats.map((chat) => chat.id) ?? []
  const prompt = (chat: LauncherChats["chats"][number]) => ({
    agentId: null,
    chat,
    actionId: "0b8f0a52-3c57-4f0e-9d57-0d9f3a1c2b4e",
    text: "hello",
    files: [],
  })

  it("publishes nothing until the picker opens", async () => {
    const { result } = renderHook(() => useLauncherChats())
    await settle()
    expect(published).not.toHaveBeenCalled()
    result.find("", null)
    await settle()
    expect(titles()).toEqual(["s1"])
    expect(published.mock.lastCall?.[0].apps.map((app) => app.name)).toEqual([
      "Slack",
      "Email",
    ])
  })

  it("stops when the picker closes", async () => {
    const { result } = renderHook(() => useLauncherChats())
    result.find("", null)
    await settle()
    result.done()
    await settle()
    published.mockClear()
    setChannels({ telegram: { rows: [row()], status: signedIn("dana") } })
    await settle()
    expect(published).not.toHaveBeenCalled()
    result.find("", null)
    await settle()
    expect(titles()).toContain("desktop-local:telegram:r1")
  })

  it("keeps who was found while the next letter's search runs", async () => {
    const { result } = renderHook(() => useLauncherChats())
    result.find("des", null)
    await settle()
    expect(titles()).toEqual(["s1"])
    // Each search starts out empty.
    setSessions([])
    result.find("desi", null)
    await settle()
    expect(titles()).toEqual(["s1"])
    // Closing the bar and typing the name again finds them at once.
    result.done()
    await settle()
    result.find("des", null)
    await settle()
    expect(titles()).toEqual(["s1"])
  })

  it("forgets who was found in another Space, account or long ago", async () => {
    const now = vi.spyOn(Date, "now")
    const { result } = renderHook(() => useLauncherChats())
    const again = async (change: () => void) => {
      setSessions([session({ provider: "slack", connectionId: "c1" })])
      result.find("des", null)
      await settle()
      expect(titles()).toEqual(["s1"])
      result.done()
      setSessions([])
      change()
      await settle()
      result.find("des", null)
      await settle()
      expect(titles()).toEqual([])
      result.done()
      await settle()
    }
    await again(() => (mocks.kgID = "other"))
    await again(() => setUser({ uid: "v" }))
    const later = Date.now() + 11 * 60_000
    await again(() => now.mockReturnValue(later))
    now.mockRestore()
  })

  it("shows who was found long ago until the server has answered", async () => {
    const now = vi.spyOn(Date, "now")
    const { result } = renderHook(() => useLauncherChats())
    result.find("", null)
    await settle()
    result.done()
    await settle()
    now.mockReturnValue(Date.now() + 11 * 60_000)
    setSessions([])
    setTyping(true)
    result.find("des", null)
    await settle()
    expect(titles()).toEqual(["s1"])
    setSearching(true)
    setTyping(false)
    await settle()
    expect(titles()).toEqual(["s1"])
    // No answer is not the answer that the chat is gone.
    setFailed(true)
    setSearching(false)
    await settle()
    expect(titles()).toEqual(["s1"])
    setFailed(false)
    await settle()
    expect(titles()).toEqual([])
    now.mockRestore()
  })

  it("keeps the chats of a Space for when it is open again", async () => {
    const { result } = renderHook(() => useLauncherChats())
    const open = async (kgID: string) => {
      result.done()
      await settle()
      mocks.kgID = kgID
      result.find("", null)
      await settle()
    }
    await open("main")
    setSessions([])
    await open("other")
    expect(titles()).toEqual([])
    await open("main")
    expect(titles()).toEqual(["s1"])
  })

  it("keeps a synced chat that belongs to another account", async () => {
    const synced = (account: string) =>
      session(
        {
          provider: "discord",
          source: "desktop-local",
          desktopChannelId: "r1",
          desktopAccountId: account,
        },
        account
      )
    mocks.connections = [
      connection({ provider: "discord", desktopAccounts: ["dana", "work"] }),
    ]
    setSessions([synced("dana"), synced("work")])
    setChannels({ discord: { rows: [row()], status: signedIn("dana") } })
    const { result } = renderHook(() => useLauncherChats())
    result.find("", null)
    await settle()
    expect(titles().sort()).toEqual(["desktop-local:discord:r1", "work"])
  })

  it("wakes only the local apps this account has used here", async () => {
    const { result } = renderHook(() => useLauncherChats())
    result.find("", null)
    await settle()
    expect(channelStatus).not.toHaveBeenCalled()
    localStorage.setItem("ditto-launcher-chat-apps:u", '["telegram"]')
    result.find("m", null)
    await settle()
    await settle()
    expect(channelStatus.mock.calls).toEqual([["telegram"]])
    expect(titles()).toContain("desktop-local:telegram:r1")
  })

  it("sends with the message's own id, so a retry can't post twice", async () => {
    const { result } = renderHook(() => useLauncherChats())
    result.find("", null)
    await settle()
    const chat = published.mock.lastCall![0].chats[0]
    expect(await result.send(prompt(chat))).toBeNull()
    expect(mocks.send).toHaveBeenCalledWith(
      "s1",
      "hello",
      prompt(chat).actionId,
      { files: [] },
      { uid: "u" }
    )
  })

  it("tells a refusal from not knowing", async () => {
    const { result } = renderHook(() => useLauncherChats())
    result.find("", null)
    await settle()
    const chat = published.mock.lastCall![0].chats[0]
    mocks.send.mockResolvedValue({ err: new DittoHTTPError(422, "no") })
    expect(await result.send(prompt(chat))).toBe("Slack said no.")
    mocks.send.mockResolvedValue({ err: new Error("timeout") })
    expect(await result.send(prompt(chat))).toMatch(/Check the chat/)
  })

  it("sends a local chat from its own account, or not at all", async () => {
    setChannels({ telegram: { rows: [row()], status: signedIn("dana") } })
    const { result } = renderHook(() => useLauncherChats())
    result.find("", null)
    await settle()
    const chat = published.mock.lastCall![0].chats.find(
      (entry) => entry.app.id === "telegram"
    )!
    expect(await result.send(prompt(chat))).toBeNull()
    expect(channelSend.mock.calls[0]).toEqual([
      "telegram",
      "r1",
      "hello",
      undefined,
      prompt(chat).actionId,
      "dana",
    ])
    setChannels({ telegram: { rows: [], status: signedIn("dana") } })
    await settle()
    expect(await result.send(prompt(chat))).toMatch(/isn’t connected/)
    expect(channelSend).toHaveBeenCalledTimes(1)
  })
})
