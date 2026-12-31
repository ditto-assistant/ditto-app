import {
  PIXEL_COLORS,
  PIXEL_SHAPES,
  type PixelAvatarCustomization,
  type PixelColor,
  type PixelShape,
  storedPixelLook,
} from "@/components/shell/pixelAvatarCustomization"
import {
  type PaperLook,
  storedPaperLook,
} from "@/components/shell/storedPaperLook"
import type { SimulatorChatAgentRow } from "./mockChatState"

const STORAGE_KEY = "ditto-simulator-agent-customizations"

// Match MergeChatAgentAvatar: an outfit-only edit must keep the original
// Paper body and tint. Only carry recognized fields from existing metadata.
export function mergeSimulatorAvatar(
  existing: unknown,
  patch: PixelAvatarCustomization
): PixelAvatarCustomization & Partial<PaperLook> {
  const paper = Object.fromEntries(
    Object.entries(storedPaperLook(existing)).filter(
      ([, value]) => value !== undefined
    )
  )
  return { ...paper, ...storedPixelLook(existing), ...patch }
}

type SavedAgentCustomization = {
  name?: string
  avatar?: PixelAvatarCustomization & Partial<PaperLook>
  pinned?: boolean
}

export function normalizeSimulatorPixelAvatar(
  raw: unknown
): PixelAvatarCustomization | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const colorRaw =
    typeof record.color === "string"
      ? record.color.trim().toLowerCase()
      : undefined
  const shapeRaw =
    typeof record.shape === "string"
      ? record.shape.trim().toLowerCase()
      : undefined
  const color =
    colorRaw && (PIXEL_COLORS as readonly string[]).includes(colorRaw)
      ? (colorRaw as PixelColor)
      : undefined
  const shape =
    shapeRaw && (PIXEL_SHAPES as readonly string[]).includes(shapeRaw)
      ? (shapeRaw as PixelShape)
      : undefined
  const outfit = storedPixelLook(record)?.outfit
  if (!color && !shape && !outfit) return undefined
  return {
    ...(color ? { color } : {}),
    ...(shape ? { shape } : {}),
    ...(outfit ? { outfit } : {}),
  }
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
      const pinned =
        typeof record.pinned === "boolean" ? record.pinned : undefined
      if (name || avatar || pinned !== undefined) {
        out[id] = {
          ...(name ? { name } : {}),
          ...(avatar
            ? { avatar: mergeSimulatorAvatar(record.avatar, avatar) }
            : {}),
          ...(pinned !== undefined ? { pinned } : {}),
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

export function readSimulatorAgentCustomizations(): Record<
  string,
  SavedAgentCustomization
> {
  return readCustomizations()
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
    if (entry.pinned !== undefined) row.pinned = entry.pinned
    if (entry.avatar) {
      row.metadata = {
        ...(row.metadata ?? {}),
        avatar: mergeSimulatorAvatar(row.metadata?.avatar, entry.avatar),
      }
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
      ...(update.pinned !== undefined ? { pinned: update.pinned } : {}),
    }
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    // Private-mode storage must not break in-memory customization.
  }
}
