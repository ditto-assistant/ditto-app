// Reserve attachment geometry on the wrapper so mixed image dimensions do not
// shift the carousel while each image loads. Generated images use their own
// intrinsic ratio because a fixed square leaves large blank bands on landscapes.
export const CHAT_ATTACHMENT_IMAGE_FRAME_CLASS =
  "relative flex w-72 max-w-full items-center justify-center overflow-hidden rounded-md border border-border bg-muted/30 sm:w-[28rem]"

export const CHAT_ATTACHMENT_IMAGE_FRAME_STYLE = {
  "aspect-ratio": "4 / 3",
} as const

export const CHAT_GENERATED_IMAGE_FRAME_CLASS =
  "relative flex w-72 max-w-full items-center justify-center overflow-hidden rounded-md border border-border bg-muted/50 sm:w-[28rem]"

export const CHAT_IMAGE_OBJECT_CLASS =
  "h-full w-full object-contain cursor-pointer transition-opacity hover:opacity-90"

export const CHAT_GENERATED_IMAGE_OBJECT_CLASS =
  "h-auto w-full max-h-[min(70dvh,38rem)] object-contain cursor-pointer transition-opacity hover:opacity-90"

/** Button that fills an image frame, so the image also opens from the keyboard. */
export const CHAT_IMAGE_BUTTON_CLASS =
  "block h-full w-full cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
