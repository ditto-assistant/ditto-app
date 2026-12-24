/**
 * `?scenario=large-account`: Maya's account plus a heavy user's directory,
 * for measuring how the agent pane loads when there is a lot of it.
 *
 * Adds LARGE_ACCOUNT_AGENTS chat agents and LARGE_ACCOUNT_CHATS chats spread
 * across them, LARGE_ACCOUNT_TODAY_CHATS of which were active in the last
 * day (so they sit under their agents in the pane), the rest over the past
 * year. Timestamps are relative to load time so "today" stays today.
 */
import type { Session } from "@/api/sessions"
import type { SimulatorChatAgentRow } from "../mockChatState"

export const LARGE_ACCOUNT_SCENARIO = "large-account"
export const LARGE_ACCOUNT_AGENTS = 300
export const LARGE_ACCOUNT_CHATS = 2000
export const LARGE_ACCOUNT_TODAY_CHATS = 60

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

const agentId = (index: number) =>
  `sim-large-agent-${String(index + 1).padStart(3, "0")}`

export function largeAccountFixture(now = Date.now()): {
  agents: SimulatorChatAgentRow[]
  sessions: Session[]
} {
  const agents = Array.from(
    { length: LARGE_ACCOUNT_AGENTS },
    (_, index): SimulatorChatAgentRow => ({
      id: agentId(index),
      kind: "chat",
      name: `Fleet agent ${String(index + 1).padStart(3, "0")}`,
      mainThreadId: `${agentId(index)}-main`,
      pinned: index < 3,
      metadata: { description: `Handles workstream ${index + 1}` },
      lastActivityAt: new Date(now - (index + 1) * 6 * HOUR_MS),
    })
  )
  const sessions = Array.from(
    { length: LARGE_ACCOUNT_CHATS },
    (_, index): Session => {
      const today = index < LARGE_ACCOUNT_TODAY_CHATS
      // Today's chats: every fifth on Ditto, the rest on the first agents.
      const owner =
        today && index % 5 === 0
          ? "main"
          : agentId(today ? index % 40 : index % LARGE_ACCOUNT_AGENTS)
      const at = new Date(
        today
          ? now - (index + 1) * 15 * 60 * 1000
          : now - (2 + ((index * 7) % 360)) * DAY_MS - (index % 24) * HOUR_MS
      ).toISOString()
      return {
        id: `sim-large-chat-${String(index + 1).padStart(4, "0")}`,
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
  return { agents, sessions }
}
