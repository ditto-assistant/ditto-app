import type { ContentV2 } from "@/api/getMemories"
import { msg, type TranslateFn } from "@/i18n"
import { countRepeatedNames } from "@/lib/attachmentRemoval"

/** What a picture in a message is called, for its alt text and button label. */
export type ChatImageName = {
  alt: string
  openLabel: string
}

/**
 * Names for a message's pictures, by position. A picture goes by its alt text,
 * else its file name. The backend stores the title it writes for a sent picture
 * as the file name. Shared names are numbered, because every pasted screenshot
 * is called "image.png".
 */
export function chatImageNames(
  images: readonly Pick<ContentV2, "alt" | "originalFilename">[],
  t: TranslateFn
): ChatImageName[] {
  const own = images.map(
    (image) => image.alt?.trim() || image.originalFilename?.trim() || ""
  )
  return countRepeatedNames(own).map(({ name, n, total }, index) => {
    if (!name && images.length === 1) {
      return {
        alt: t(msg("Image")),
        openLabel: t(msg("Open image attachment")),
      }
    }
    const alt = !name
      ? t(msg("Image {{n}}"), { n: index + 1 })
      : total > 1
        ? t(msg("{{name}} ({{n}} of {{total}})"), { name, n, total })
        : name
    return { alt, openLabel: t(msg("Open image: {{name}}"), { name: alt }) }
  })
}
