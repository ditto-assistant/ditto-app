import { createEffect } from "solid-js"
import { toast } from "sonner-solid"
import { useAuth } from "@/hooks/useAuth"

const WELCOME_KEY = "ditto_has_seen_welcome"

/**
 * Detects first-time users and shows a welcome experience.
 * Triggers after TOS acceptance (hasSeenTOS = true) and before welcome has been shown.
 * Only runs once per browser.
 */
export function useFirstTimeUser() {
  const { user } = useAuth()

  createEffect(() => {
    const currentUser = user()
    if (!currentUser?.uid) return

    const hasSeenTOS = localStorage.getItem("hasSeenTOS") === "true"
    const hasSeenWelcome = localStorage.getItem(WELCOME_KEY) === "true"

    if (hasSeenTOS && !hasSeenWelcome) {
      // Mark as seen immediately to avoid double-showing
      localStorage.setItem(WELCOME_KEY, "true")

      // Small delay so the app finishes loading before showing toast
      setTimeout(() => {
        toast.success("Welcome to Ditto! 👋", {
          description:
            "Ask me anything. I remember our conversations and get better over time.",
          duration: 6000,
        })
      }, 1200)
    }
  })
}
