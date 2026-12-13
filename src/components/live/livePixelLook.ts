import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { activeBotFor } from "@/components/shell/activeBot"
import { storedPaperLook } from "@/components/shell/PaperAvatar"
import {
  PIXEL_PALETTES,
  type PixelColor,
  pixelLookFor,
  type PixelShape,
  storedPixelLook,
} from "@/components/shell/PixelAvatar"

export interface ResolvedPixelLook {
  color: PixelColor
  shape: PixelShape
  tint: string
  rimColor: string
  coreColor: string
}

/**
 * Resolve the holographic Pixel look (shape + colour palette) for a given
 * thread/agent in a graph. Matches SendMessage's activePixelStage logic so
 * in-app PixelCompanion, LiveModeDock, and Desktop's floating Pixel window
 * always display the exact same companion silhouette and colours.
 */
export function resolvePixelLookForThread(
  threadId: string | null | undefined,
  sessions: readonly Session[],
  agents: readonly ChatAgent[],
  kgId: string | undefined
): ResolvedPixelLook {
  const scopeKg = kgId || ""
  const bot = activeBotFor(threadId ?? null, sessions, agents)
  if (
    !bot ||
    bot.kind === "main" ||
    (typeof bot.metadata.logoKey === "string" &&
      bot.metadata.logoKey.length > 0)
  ) {
    const mainAgent =
      bot?.kind === "main"
        ? bot
        : agents.find(
            (agent) => agent.kind === "main" && (agent.kgId || "") === scopeKg
          )
    const mainLook = pixelLookFor({
      id: mainAgent?.id ?? "main",
      kind: "main",
      name: mainAgent?.name,
      pixelLook: storedPixelLook(mainAgent?.metadata.avatar),
    })
    const mainPalette = PIXEL_PALETTES[mainLook.color]
    return {
      color: mainLook.color,
      shape: mainLook.shape,
      tint: mainPalette.accent,
      rimColor: mainLook.color === "tide" ? "#B9F6F8" : mainPalette.rim,
      coreColor: mainPalette.core,
    }
  }

  const look = pixelLookFor({
    id: bot.id,
    kind: bot.kind,
    name: bot.name,
    description:
      typeof bot.metadata.description === "string"
        ? bot.metadata.description
        : "",
    paperLook: storedPaperLook(bot.metadata.avatar),
    pixelLook: storedPixelLook(bot.metadata.avatar),
  })
  const palette = PIXEL_PALETTES[look.color]
  return {
    color: look.color,
    shape: look.shape,
    tint: palette.accent,
    rimColor: palette.rim,
    coreColor: palette.core,
  }
}
