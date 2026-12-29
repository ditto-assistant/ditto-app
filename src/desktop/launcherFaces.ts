import { createEffect, createSignal, onSettled } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { pixelStudio, wantPixel3D } from "@/components/pixel3d/pixelState"
import { agentPixelWish } from "@/components/shell/AgentAvatar"

/** The size the bar shows a face at, in CSS pixels. */
const SIZE = 28

/**
 * Pictures of the agents' 3D Pixels. The launcher bar is a page of its own
 * without 3D, so this window draws them and it shows the result. Empty until
 * a face is drawn, and wherever 3D isn't available.
 */
export function useLauncherFaces(agents: () => readonly ChatAgent[]) {
  wantPixel3D()
  // The bar follows the system's appearance, whatever theme Ditto wears.
  const system = window.matchMedia("(prefers-color-scheme: dark)")
  const [dark, setDark] = createSignal(system.matches)
  onSettled(() => {
    const follow = () => setDark(system.matches)
    system.addEventListener("change", follow)
    return () => system.removeEventListener("change", follow)
  })

  const pictures = new Map<string, string>()
  const [drawn, setDrawn] = createSignal(0)
  /** Something was drawn that the bar hasn't been given yet. */
  let fresh = false
  const wishOf = (agent: ChatAgent) => {
    const wish = agentPixelWish(agent, SIZE)
    return { key: JSON.stringify([wish, dark()]), wish, dark: dark() }
  }

  createEffect(
    () => ({ studio: pixelStudio(), wishes: agents().map(wishOf) }),
    ({ studio, wishes }) => {
      if (!studio) return
      let timer: ReturnType<typeof setTimeout> | undefined
      // A new head takes a while to build, so they are drawn one at a time.
      const next = () => {
        const wanted = wishes.find(({ key }) => !pictures.has(key))
        const picture = wanted && studio.picturePixel(wanted.wish, wanted.dark)
        if (picture) {
          pictures.set(wanted.key, picture)
          fresh = true
          timer = setTimeout(next, 0)
        } else if (fresh) {
          fresh = false
          setDrawn((count) => count + 1)
        }
      }
      timer = setTimeout(next, 0)
      return () => clearTimeout(timer)
    }
  )

  return (agent: ChatAgent): string => {
    drawn()
    return pictures.get(wishOf(agent).key) ?? ""
  }
}
