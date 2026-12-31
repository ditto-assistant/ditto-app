import type { DesktopCapabilitiesBridge } from "@/types/desktopCapabilities"

export type LocalRetrievalBackend =
  | "doc_pointer_v3"
  | "cpm_v3"
  | "potion-base-8M"

function getDesktopCapabilities(): DesktopCapabilitiesBridge | undefined {
  if (typeof window === "undefined") return undefined
  return window.dittoDesktop?.capabilities
}

/**
 * Pluggable Phase 3 local retrieval & context-packing bridge.
 *
 * When companion MLX 8-bit models (DocPointer v3 / CPM v3) are installed and
 * serving on loopback, routes reranking and context packing through Desktop IPC.
 * Otherwise falls back seamlessly to the bundled `potion-base-8M` order.
 */
export async function rankPassagesWithCompanionModel(
  uid: string,
  query: string,
  passages: string[],
  limit: number
): Promise<{ passages: string[]; provider: string; usedCompanion: boolean }> {
  if (passages.length === 0) {
    return { passages: [], provider: "potion-base-8M", usedCompanion: false }
  }
  const caps = getDesktopCapabilities()
  if (!caps?.sovereignLocalRankPassages) {
    return {
      passages: passages.slice(0, limit),
      provider: "potion-base-8M",
      usedCompanion: false,
    }
  }
  try {
    const res = await caps.sovereignLocalRankPassages(uid, {
      query,
      passages,
      limit,
    })
    if (res.ok && res.value.used && res.value.passages.length > 0) {
      return {
        passages: res.value.passages.slice(0, limit),
        provider: res.value.provider,
        usedCompanion: true,
      }
    }
  } catch {
    // Seamless fallback to bundled potion-base-8M ranking.
  }
  return {
    passages: passages.slice(0, limit),
    provider: "potion-base-8M",
    usedCompanion: false,
  }
}

export async function packPassagesWithCompanionModel(
  uid: string,
  query: string,
  passages: string[],
  budgetTokens = 2048
): Promise<{ passages: string[]; provider: string; usedCompanion: boolean }> {
  if (passages.length === 0) {
    return { passages: [], provider: "passthrough", usedCompanion: false }
  }
  const caps = getDesktopCapabilities()
  if (!caps?.sovereignLocalPackContext) {
    return { passages, provider: "passthrough", usedCompanion: false }
  }
  try {
    const res = await caps.sovereignLocalPackContext(uid, {
      query,
      passages,
      budgetTokens,
    })
    if (res.ok && res.value.used && res.value.passages.length > 0) {
      return {
        passages: res.value.passages,
        provider: res.value.provider,
        usedCompanion: true,
      }
    }
  } catch {
    // Seamless fallback to unpacked excerpts.
  }
  return { passages, provider: "passthrough", usedCompanion: false }
}
