/**
 * `?scenario=heavy-account`: Maya's account at the size of the heaviest real
 * account we measure first loads against (DITTO-2237): 510 chat agents, 662
 * chats, 54 Telegram chats holding about 30,000 messages between them.
 *
 * Only the shape is copied (counts, not content). Agent and chat timestamps
 * are relative to load time so "today" stays today. Telegram messages are
 * built on first read of each chat, so the mock does not spend the first
 * frame building rows the app has not asked for.
 */
import type { Session } from "@/api/sessions"
import type {
  SimulatorChatAgentRow,
  SimulatorConnectorMessage,
} from "../mockChatState"

export const HEAVY_ACCOUNT_SCENARIO = "heavy-account"
export const HEAVY_ACCOUNT_AGENTS = 510
export const HEAVY_ACCOUNT_CHATS = 662
export const HEAVY_ACCOUNT_TODAY_CHATS = 40
export const HEAVY_ACCOUNT_TELEGRAM_CHATS = 54
export const HEAVY_ACCOUNT_TELEGRAM_MESSAGES = 30_000

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

const agentId = (index: number) =>
  `sim-heavy-agent-${String(index + 1).padStart(3, "0")}`
export const heavyTelegramChatId = (index: number) =>
  `external:telegram-heavy-${String(index + 1).padStart(2, "0")}`

export function heavyAccountFixture(now = Date.now()): {
  agents: SimulatorChatAgentRow[]
  sessions: Session[]
} {
  const agents = Array.from(
    { length: HEAVY_ACCOUNT_AGENTS },
    (_, index): SimulatorChatAgentRow => ({
      id: agentId(index),
      kind: "chat",
      name: `Fleet agent ${String(index + 1).padStart(3, "0")}`,
      mainThreadId: `${agentId(index)}-main`,
      pinned: index < 3,
      metadata: { description: `Handles workstream ${index + 1}` },
      lastActivityAt: new Date(now - (index + 1) * 3 * HOUR_MS),
    })
  )
  const chats = Array.from(
    { length: HEAVY_ACCOUNT_CHATS },
    (_, index): Session => {
      const today = index < HEAVY_ACCOUNT_TODAY_CHATS
      const owner =
        today && index % 5 === 0
          ? "main"
          : agentId(today ? index % 30 : index % HEAVY_ACCOUNT_AGENTS)
      const at = new Date(
        today
          ? now - (index + 1) * 20 * 60 * 1000
          : now - (2 + ((index * 7) % 360)) * DAY_MS - (index % 24) * HOUR_MS
      ).toISOString()
      return {
        id: `sim-heavy-chat-${String(index + 1).padStart(4, "0")}`,
        type: "chat",
        title: `${today ? "Today" : "Earlier"} chat ${index + 1}`,
        status: "active",
        pinned: false,
        metadata: null,
        agentId: owner,
        createdAt: at,
        updatedAt: at,
      }
    }
  )
  const telegram = Array.from(
    { length: HEAVY_ACCOUNT_TELEGRAM_CHATS },
    (_, index): Session => {
      const at = new Date(now - index * 2 * HOUR_MS).toISOString()
      const chat = `Heavy Telegram chat ${index + 1}`
      return {
        id: heavyTelegramChatId(index),
        type: "external",
        title: chat,
        status: "active",
        pinned: false,
        metadata: {
          source: "telegram",
          provider: "telegram",
          logoKey: "telegram",
          connector: "Telegram",
          chat,
          connectorThreadKind: index % 3 === 0 ? "group" : "dm",
        },
        createdAt: at,
        updatedAt: at,
      }
    }
  )
  return { agents, sessions: [...chats, ...telegram] }
}

/** The messages of one heavy Telegram chat, oldest → newest. */
export function heavyTelegramMessages(
  index: number,
  now = Date.now()
): SimulatorConnectorMessage[] {
  const per = Math.floor(
    HEAVY_ACCOUNT_TELEGRAM_MESSAGES / HEAVY_ACCOUNT_TELEGRAM_CHATS
  )
  const key = `tgh${index + 1}`
  const newest = now - index * 2 * HOUR_MS
  return Array.from({ length: per }, (_, i) => {
    const fromSelf = i % 4 === 3
    const sender = fromSelf ? "U-self" : `U-${key}-${i % 5}`
    return {
      id: `sim-cm-${key}-${i + 1}`,
      messageId: `plat-${key}-${i + 1}`,
      senderId: sender,
      senderName: fromSelf ? "Maya Rivera" : `Member ${(i % 5) + 1}`,
      text: `Message ${i + 1} in chat ${index + 1}: status update and next steps for the week.`,
      sentAt: new Date(newest - (per - i) * 7 * 60 * 1000).toISOString(),
      isFromSelf: fromSelf,
    }
  })
}

/**
 * `?scenario=connector-heavy-account`: the same heaviest real account, with
 * the agent mix its directory actually has (DITTO-2553): 436 connector
 * agents (one per connected conversation), 21 chat agents and 9 MCP agents,
 * 783 chats, and the 54 Telegram conversations holding about 30,000
 * messages among the connector agents. Counts only, read from production.
 */
export const CONNECTOR_HEAVY_ACCOUNT_SCENARIO = "connector-heavy-account"
export const CONNECTOR_HEAVY_CONNECTOR_AGENTS = 436
export const CONNECTOR_HEAVY_CHAT_AGENTS = 21
export const CONNECTOR_HEAVY_MCP_AGENTS = 9
export const CONNECTOR_HEAVY_CHATS = 783

const CONNECTOR_PROVIDERS = ["slack", "discord", "groupme", "whatsapp"] as const

const connectorThreadId = (index: number) =>
  index < HEAVY_ACCOUNT_TELEGRAM_CHATS
    ? heavyTelegramChatId(index)
    : `external:${CONNECTOR_PROVIDERS[index % CONNECTOR_PROVIDERS.length]}-heavy-${String(index + 1).padStart(3, "0")}`

export function connectorHeavyAccountFixture(now = Date.now()): {
  agents: SimulatorChatAgentRow[]
  sessions: Session[]
} {
  const ownAgentId = (index: number) =>
    index < CONNECTOR_HEAVY_CHAT_AGENTS
      ? `sim-heavy-agent-${String(index + 1).padStart(3, "0")}`
      : `sim-heavy-mcp-${String(index - CONNECTOR_HEAVY_CHAT_AGENTS + 1).padStart(2, "0")}`
  const own = Array.from(
    { length: CONNECTOR_HEAVY_CHAT_AGENTS + CONNECTOR_HEAVY_MCP_AGENTS },
    (_, index): SimulatorChatAgentRow => {
      const mcp = index >= CONNECTOR_HEAVY_CHAT_AGENTS
      return {
        id: ownAgentId(index),
        kind: mcp ? "mcp" : "chat",
        name: mcp
          ? `MCP client ${index - CONNECTOR_HEAVY_CHAT_AGENTS + 1}`
          : `Fleet agent ${String(index + 1).padStart(3, "0")}`,
        mainThreadId: `${ownAgentId(index)}-main`,
        pinned: index < 3,
        metadata: { description: `Handles workstream ${index + 1}` },
        lastActivityAt: new Date(now - (index + 1) * 3 * HOUR_MS),
      }
    }
  )
  const connectorSessions: Session[] = []
  const connectors = Array.from(
    { length: CONNECTOR_HEAVY_CONNECTOR_AGENTS },
    (_, index): SimulatorChatAgentRow => {
      const id = connectorThreadId(index)
      const provider =
        index < HEAVY_ACCOUNT_TELEGRAM_CHATS
          ? "telegram"
          : CONNECTOR_PROVIDERS[index % CONNECTOR_PROVIDERS.length]
      const chat =
        index < HEAVY_ACCOUNT_TELEGRAM_CHATS
          ? `Heavy Telegram chat ${index + 1}`
          : `${provider} conversation ${index + 1}`
      // Telegram sessions match their message timeline (heavyTelegramMessages
      // anchors chat `index` at now - index * 2h); the rest are spread out.
      const at = new Date(
        index < HEAVY_ACCOUNT_TELEGRAM_CHATS
          ? now - index * 2 * HOUR_MS
          : now - index * 47 * 60 * 1000
      )
      connectorSessions.push({
        id,
        type: "external",
        title: chat,
        status: "active",
        pinned: false,
        metadata: {
          source: provider,
          provider,
          logoKey: provider,
          connector: provider[0]!.toUpperCase() + provider.slice(1),
          chat,
          connectorThreadKind: index % 3 === 0 ? "group" : "dm",
        },
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
      })
      return {
        id,
        kind: "connector",
        name: chat,
        mainThreadId: id,
        pinned: false,
        metadata: { provider, source: provider },
        lastActivityAt: at,
      }
    }
  )
  const chats = Array.from(
    { length: CONNECTOR_HEAVY_CHATS },
    (_, index): Session => {
      const today = index < HEAVY_ACCOUNT_TODAY_CHATS
      const at = new Date(
        today
          ? now - (index + 1) * 20 * 60 * 1000
          : now - (2 + ((index * 7) % 360)) * DAY_MS - (index % 24) * HOUR_MS
      ).toISOString()
      return {
        id: `sim-heavy-chat-${String(index + 1).padStart(4, "0")}`,
        type: "chat",
        title: `${today ? "Today" : "Earlier"} chat ${index + 1}`,
        status: "active",
        pinned: false,
        metadata: null,
        agentId:
          index % 4 === 0
            ? "main"
            : ownAgentId(
                index %
                  (CONNECTOR_HEAVY_CHAT_AGENTS + CONNECTOR_HEAVY_MCP_AGENTS)
              ),
        createdAt: at,
        updatedAt: at,
      }
    }
  )
  return {
    agents: [...own, ...connectors],
    sessions: [...chats, ...connectorSessions],
  }
}
