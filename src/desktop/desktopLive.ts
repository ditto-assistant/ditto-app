import type { User } from "firebase/auth"
import type { DittoDesktopComputerLiveAPI } from "@/types/desktop"
import { computerLiveBridge, onComputerLiveEvent } from "./desktopComputerLive"

// Ported from ditto-desktop renderer/desktopLive.ts@d30f753.
// Main asks for a token each time Live connects; it keeps it in memory only.
export function answerDesktopLiveTokens(
  user: Pick<User, "getIdToken"> | null,
  desktop: DittoDesktopComputerLiveAPI | undefined = computerLiveBridge()
): () => void {
  if (!desktop) return () => {}
  // A running session would keep acting on this computer for whoever signed out.
  if (!user) void desktop.liveStop()
  return onComputerLiveEvent(desktop, "live-token-request", ({ id }) => {
    if (!user) {
      void desktop.liveTokenReply(id, {
        error: "Sign in to Ditto Desktop before starting Live.",
      })
      return
    }
    user.getIdToken().then(
      (token) => void desktop.liveTokenReply(id, { token }),
      () =>
        void desktop.liveTokenReply(id, {
          error: "Ditto could not refresh your sign-in.",
        })
    )
  })
}
