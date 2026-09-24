import { z } from "zod"
import type { ContentV2 } from "@/types/memory"

export const TurnCompactionSnapshotSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string(),
  stage: z.enum(["fold", "microcompact"]),
  turn: z.number().int().nonnegative(),
  foldedMessages: z.number().int().nonnegative(),
  charsBefore: z.number().nonnegative(),
  charsAfter: z.number().nonnegative(),
  summary: z.string(),
})

export type TurnCompactionSnapshot = z.infer<
  typeof TurnCompactionSnapshotSchema
>

export function parseTurnCompaction(
  value: unknown
): TurnCompactionSnapshot | null {
  try {
    const result = TurnCompactionSnapshotSchema.safeParse(
      typeof value === "string" ? JSON.parse(value) : value
    )
    return result.success ? result.data : null
  } catch {
    return null
  }
}

/** Replayed frames must not duplicate a pass or overwrite an older snapshot. */
export function appendTurnCompaction(
  output: ContentV2[],
  value: unknown
): void {
  const snapshot = parseTurnCompaction(value)
  if (
    !snapshot ||
    output.some(
      (part) =>
        part.type === "compaction" &&
        parseTurnCompaction(part.content)?.id === snapshot.id
    )
  )
    return
  output.push({ type: "compaction", content: JSON.stringify(snapshot) })
}
