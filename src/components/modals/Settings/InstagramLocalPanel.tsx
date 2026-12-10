import { Camera } from "lucide-solid"
import { Component, createEffect, createSignal, Show } from "solid-js"
import { FLAG_INSTAGRAM_LOCAL } from "@/api/features"
import { Button } from "@/components/ui/button"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { instagramLocalBridge } from "@/lib/instagramLocalClient"

export const InstagramLocalPanel: Component<{
  onSignedInChange?: (signedIn: boolean) => void
}> = (props) => {
  const t = useT()
  const enabled = useFeature(FLAG_INSTAGRAM_LOCAL)
  const [username, setUsername] = createSignal<string | null>(null)
  const [signedIn, setSignedIn] = createSignal(false)
  const [scheduledCount, setScheduledCount] = createSignal(0)
  const [message, setMessage] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)

  const refresh = async () => {
    const bridge = instagramLocalBridge()
    if (!bridge) {
      setMessage(t(msg("Instagram in Ditto is available in the desktop app.")))
      return
    }
    const status = await bridge.status()
    if (!status.ok) {
      setMessage(t(msg("Could not read the local Instagram session.")))
      return
    }
    const signed = status.value.signedIn === true
    setSignedIn(signed)
    setUsername(status.value.username ?? null)
    setScheduledCount(status.value.scheduledCount)
    props.onSignedInChange?.(signed)
  }

  createEffect(enabled, (on) => {
    if (!on) {
      setUsername(null)
      setSignedIn(false)
      props.onSignedInChange?.(false)
      return
    }
    void refresh()
  })

  const openSignIn = async () => {
    const bridge = instagramLocalBridge()
    if (!bridge) return
    setBusy(true)
    setMessage(null)
    try {
      const result = await bridge.openSignIn()
      if (!result.ok) {
        setMessage(t(msg("Could not open Instagram in the Ditto browser.")))
        return
      }
      if (!result.value.ok && result.value.code !== "needs_sign_in") {
        setMessage(t(msg("Could not check the Instagram session. Try again.")))
        return
      }
      const signed = result.value.signedIn === true
      setSignedIn(signed)
      setUsername(result.value.username ?? null)
      props.onSignedInChange?.(signed)
      if (result.value.signedIn !== true) {
        setMessage(
          t(
            msg(
              "Sign in to Instagram in the browser window. Ditto does not see your password."
            )
          )
        )
      }
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    const bridge = instagramLocalBridge()
    if (!bridge) return
    setBusy(true)
    try {
      const result = await bridge.disconnect()
      if (!result.ok) {
        setMessage(
          t(msg("Could not stop Instagram or cancel local schedules."))
        )
        return
      }
      const signed = result.value.signedIn === true
      setSignedIn(signed)
      setUsername(signed ? (result.value.username ?? null) : null)
      setScheduledCount(0)
      props.onSignedInChange?.(signed)
      setMessage(
        t(
          msg(
            "Ditto stopped driving Instagram and cancelled local schedules. Sign out inside Instagram if you want that session gone."
          )
        )
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show when={enabled()}>
      <section class="space-y-3" data-testid="instagram-local-panel">
        <div class="flex items-center gap-2">
          <Camera size={18} />
          <h3 class="text-sm font-medium">
            <T>Instagram on this computer</T>
          </h3>
        </div>
        <p class="text-sm text-muted-foreground">
          <T>
            Instagram opens in Ditto's browser profile. You sign in yourself.
            Posts and carousels are published from that session. Ditto does not
            copy cookies or your password.
          </T>
        </p>
        <Show when={signedIn() && username()}>
          <p class="text-sm">
            <T>Signed in as</T> @{username()}
          </p>
        </Show>
        <Show when={scheduledCount() > 0}>
          <p class="text-sm text-muted-foreground">
            {scheduledCount()} <T>local schedules waiting on this computer.</T>
          </p>
        </Show>
        <Show when={message()}>
          <p class="text-sm" role="status">
            {message()}
          </p>
        </Show>
        <div class="flex gap-2">
          <Button
            type="button"
            disabled={busy()}
            onClick={() => void openSignIn()}
          >
            <T>Open Instagram</T>
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy()}
            onClick={() => void disconnect()}
          >
            <T>Stop driving Instagram</T>
          </Button>
        </div>
      </section>
    </Show>
  )
}
