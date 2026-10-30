import type { JSX } from "@solidjs/web"

export const NATIVE_TOASTER_TOP = "calc(env(safe-area-inset-top, 0px) + 20px)"

type ToasterLayoutOptions = {
  isNative: boolean
  isPWA: boolean
}

type ToasterLayout = {
  offset: number
  style?: JSX.CSSProperties
}

export function getToasterLayout(options: ToasterLayoutOptions): ToasterLayout {
  const offset = options.isPWA ? 120 : 50

  if (!options.isNative) {
    return { offset }
  }

  return {
    offset,
    style: {
      top: NATIVE_TOASTER_TOP,
    },
  }
}
