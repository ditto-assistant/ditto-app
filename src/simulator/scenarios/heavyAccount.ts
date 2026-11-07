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
