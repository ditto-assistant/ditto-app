// Reserve chat image geometry on non-replaced elements. Browsers may revise
// <img> sizing after natural dimensions load, but wrapper boxes stay stable.
export const CHAT_ATTACHMENT_IMAGE_FRAME_CLASS =
  "relative flex w-72 max-w-full items-center justify-center overflow-hidden rounded-md border border-border bg-muted/30 sm:w-[28rem]"

export const CHAT_ATTACHMENT_IMAGE_FRAME_STYLE = {
  "aspect-ratio": "4 / 3",
} as const

export const CHAT_GENERATED_IMAGE_FRAME_CLASS =
  "relative flex w-72 max-w-full items-center justify-center overflow-hidden rounded-md border border-border bg-muted/50 sm:w-[28rem]"

export const CHAT_GENERATED_IMAGE_FRAME_STYLE = {
  "aspect-ratio": "1 / 1",
} as const

export const CHAT_IMAGE_OBJECT_CLASS =
  "h-full w-full object-contain cursor-pointer transition-opacity hover:opacity-90"
