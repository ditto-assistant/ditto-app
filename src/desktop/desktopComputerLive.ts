import type {
  DesktopComputerLiveEvent,
  DesktopComputerLiveResult,
  DittoDesktopComputerLiveAPI,
} from "@/types/desktop"

/** The desktop shell's Computer Use and Live bridge, when this is Ditto Desktop. */
export function computerLiveBridge(): DittoDesktopComputerLiveAPI | undefined {
  if (typeof window === "undefined") return undefined
  return window.dittoDesktop?.computerLive
}

export function computerLiveValue<T>(
  result: DesktopComputerLiveResult<T> | undefined
): T | undefined {
  return result?.ok ? result.value : undefined
}

export function onComputerLiveEvent<T extends DesktopComputerLiveEvent["type"]>(
  bridge: DittoDesktopComputerLiveAPI,
  type: T,
  listener: (event: Extract<DesktopComputerLiveEvent, { type: T }>) => void
): () => void {
  return bridge.onEvent((event) => {
    if (event.type === type)
      listener(event as Extract<DesktopComputerLiveEvent, { type: T }>)
  })
}
