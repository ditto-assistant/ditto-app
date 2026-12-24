import { createSignal } from "solid-js"

type DiscordEvents = typeof import("./discordEventChunk")

const [loaded, setLoaded] = createSignal<DiscordEvents>()
let loading = false

/**
 * The code that reads and draws Discord gateway events, or undefined until it
 * has loaded. The first call starts the download, so call it only for a turn
 * `isDiscordWebhookTurn` accepts. A failed download is tried again by the next
 * call; until then the row says only "Discord" and opens the plain message.
 */
export const discordEvents = (): DiscordEvents | undefined => {
  if (!loading) {
    loading = true
    import("./discordEventChunk").then(
      (module) => setLoaded(() => module),
      () => {
        loading = false
      }
    )
  }
  return loaded()
}
