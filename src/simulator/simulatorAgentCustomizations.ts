import {
  type PixelAvatarCustomization,
  storedPixelLook,
} from "@/components/shell/PixelAvatar"
import type { SimulatorChatAgentRow } from "./mockChatState"

const STORAGE_KEY = "ditto-simulator-agent-customizations"

type SavedAgentCustomization = {
  name?: string
  avatar?: PixelAvatarCustomization
}

function readCustomizations(): Record<string, SavedAgentCustomization> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {}
    const out: Record<string, SavedAgentCustomization> = {}
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
      const record = entry as Record<string, unknown>
      const name =
        typeof record.name === "string" && record.name.trim()
          ? record.name.trim()
          : undefined
      const avatar = storedPixelLook(record.avatar)
      if (name || avatar) {
        out[id] = { ...(name ? { name } : {}), ...(avatar ? { avatar } : {}) }
      }
    }
    return out
  } catch {
    return {}
  }
}

export function getSimulatorAgentCustomization(
  agentId: string
): SavedAgentCustomization | undefined {
  return readCustomizations()[agentId]
}

export function restoreSimulatorAgentCustomizations(
  rows: SimulatorChatAgentRow[]
): void {
  const saved = readCustomizations()
  for (const row of rows) {
    const entry = saved[row.id]
    if (!entry) continue
    if (entry.name) row.name = entry.name
    if (entry.avatar) {
      row.metadata = { ...(row.metadata ?? {}), avatar: entry.avatar }
    }
  }
}

export function persistSimulatorAgentCustomization(
  agentId: string,
  update: SavedAgentCustomization
): void {
  try {
    const saved = readCustomizations()
    const previous = saved[agentId] ?? {}
    saved[agentId] = {
      ...previous,
      ...(update.name !== undefined ? { name: update.name } : {}),
      ...(update.avatar !== undefined ? { avatar: update.avatar } : {}),
    }
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    // Private-mode storage must not break in-memory customization.
  }
}
