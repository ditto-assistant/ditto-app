import { createEffect, Show } from "solid-js"
import { msg, useT } from "@/i18n"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  hasAcceptedCurrentTOS,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import {
  defaultPlayReferrerDeps,
  inStoreLinkHorizon,
  reportPlayInstallReferrer,
} from "@/lib/playInstallReferrer"
import { isNativeAndroidPlatform } from "@/lib/platform"

function safeIsAndroid(): boolean {
  try {
    return isNativeAndroidPlatform() && inStoreLinkHorizon(Date.now())
  } catch {
    return false
  }
}

/**
 * Renders nothing. Mounted only in the Android app while a store-link flight
 * can still be reported, and only acts once the account has accepted the
 * current Terms and the AI processing notice. Then, for a brand-new account
 * that installed from a published paid X store link, it asks once whether
 * Ditto may record which ad it came from (see `reportPlayInstallReferrer`).
 */
export default function PlayInstallReferrerConsent() {
  return (
    <Show when={safeIsAndroid()}>
      <AndroidStoreLinkConsent />
    </Show>
  )
}

function AndroidStoreLinkConsent() {
  const auth = useAuth()
  const dialog = useConfirmationDialog()
  const tos = useTermsOfService()
  const ai = useAIDataConsent()
  const t = useT()

  createEffect(
    () => {
      const user = auth.user()
      if (!user || ai.isLoading() || !ai.hasAccepted()) return null
      return hasAcceptedCurrentTOS(tos.status, tos.tos, user.uid) ? user : null
    },
    (user) => {
      if (!user) return
      void reportPlayInstallReferrer(user, {
        ...defaultPlayReferrerDeps,
        currentUid: () => auth.user()?.uid,
        ask: () =>
          dialog.requestConfirmation({
            title: t(msg("May Ditto link this X ad to your account?")),
            content: t(
              msg(
                "To measure how our ads perform, Ditto would save the campaign name and check whether you make a Google Play purchase in your first 30 days. We delete this link after 120 days or when you delete your account. We share nothing with X or other advertisers. Saying no won’t affect your access."
              )
            ),
            confirmLabel: t(msg("Yes, link the ad")),
            cancelLabel: t(msg("No thanks")),
          }),
      })
    }
  )

  return null
}
