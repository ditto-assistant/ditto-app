import qrcode from "qrcode-generator"
import { Component, createMemo, Show } from "solid-js"

import { cn } from "@/lib/utils"

/**
 * Renders a QR code for a device-pairing payload (WhatsApp's linked-device
 * string, Google Messages' pairing URL). Encoded locally so the payload never
 * leaves the page as an image request; drawn into an <img> rather than
 * innerHTML so nothing from the payload is interpreted as markup.
 *
 * Returns a visible fallback instead of throwing when the payload is too long
 * for a QR symbol — a pairing string that can't be drawn is a bug to surface,
 * not a reason to blank the Connections tab.
 */
const QRCodeImage: Component<{
  value: string
  /** Accessible description of what scanning the code does. */
  label: string
  class?: string
}> = (props) => {
  const dataUrl = createMemo<string | null>(() => {
    if (!props.value) return null
    try {
      // Type 0 auto-sizes the symbol; "M" keeps it scannable on a laptop screen
      // at ~200px, which is what phone cameras see through the pairing scanner.
      const qr = qrcode(0, "M")
      qr.addData(props.value, "Byte")
      qr.make()
      return qr.createDataURL(4, 2)
    } catch {
      return null
    }
  })

  return (
    <Show
      when={dataUrl()}
      fallback={
        <p class="text-xs text-destructive" role="alert">
          Couldn't draw the QR code. Try again in a moment.
        </p>
      }
    >
      {(src) => (
        <img
          src={src()}
          alt={props.label}
          width={200}
          height={200}
          class={cn(
            "h-[200px] w-[200px] rounded-md border bg-white p-1",
            props.class
          )}
          style={{ "image-rendering": "pixelated" }}
        />
      )}
    </Show>
  )
}

export default QRCodeImage
