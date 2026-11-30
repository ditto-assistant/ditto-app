import { createEffect, createMemo, Show } from "solid-js"
import { ConnectorListSchema } from "@/api/connectors"
import { FLAG_CHAT_CONNECTORS, FLAG_INBOX_FIRST_SETUP } from "@/api/features"
import { ENCRYPTION_OFFER } from "@/api/onboardingNotifications"
import {
  ChatAppConnectionsCard,
  type ChatAppDiscoveryApp,
} from "@/components/chat-message/ChatAppConnectionsCard"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useFeature } from "@/hooks/useFeatures"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { msg, T, useT } from "@/i18n"
import { SETUP_APPS_STEP } from "@/lib/conversationalOnboarding"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  useConversationalOnboarding,
  useSetupSteps,
} from "./conversationalOnboardingState"
import { answerSetupStep } from "./setupFollowUp"

/**
 * The chat apps Ditto offers when the person says "No, I'm good" to Gmail in
 * inbox-first setup (DITTO-2777): the `messaging_apps` card of the
 * `onboarding.inbox_declined` system notification, in Main, under Ditto's
 * "Do you chat on any of these?".
 *
 * It offers only the apps the account's own connector catalog can connect
 * (the same catalog the setup chat reads), in the order the server listed
 * them, and each connects inside the card as in the setup chat (DITTO-2778):
 * a form under the tiles, or a sign-in pop-out that comes back here. Done
 * (once one is connected) or Not now records the `messaging` step, and the
 * suggested agents come next.
 *
 * It belongs to setup: once setup is over, or the step is answered, Ditto's
 * message stays and the card goes. With none of the apps to offer, the step
 * is answered as not now at once, so setup never waits on an empty card.
 */
export default function MessagingAppsCard(props: { apps: readonly string[] }) {
  const t = useT()
  const { user } = useAuth()
  const phase = useConversationalOnboarding()
  const steps = useSetupSteps()
  const patch = usePatchOnboardingProfile()
  const conversation = useConversationHistory()
  const inboxFirst = useFeature(FLAG_INBOX_FIRST_SETUP)
  const chatConnectors = useFeature(FLAG_CHAT_CONNECTORS)
  const open = () =>
    inboxFirst() && phase() === "agreed" && steps().messaging === undefined
  // Shared with Home's connect tiles (HomeSurface).
  const connectors = useDittoQuery({
    queryKey: "onboarding-connectors",
    url: (uid) => `/api/v5/users/${encodeURIComponent(uid)}/connectors`,
    schema: ConnectorListSchema,
    transform: (data) => data.connectors,
    enabled: () => open() && chatConnectors(),
    staleTime: 30_000,
  })
  const apps = createMemo((): ChatAppDiscoveryApp[] => {
    const catalog = chatConnectors() ? (queryData(connectors) ?? []) : []
    return props.apps.flatMap((slug): ChatAppDiscoveryApp[] => {
      const connector = catalog.find(
        (entry) => entry.id === slug && entry.enabled && !entry.comingSoon
      )
      if (!connector) return []
      return [
        {
          slug,
          name: connector.name,
          source: "ditto",
          connectionStatus: "available",
          connectUrl: `/connections/apps?connect=${encodeURIComponent(slug)}&connectSource=ditto`,
        },
      ]
    })
  })

  const answer = (connected: readonly ChatAppDiscoveryApp[]) => {
    const resolution = connected.length > 0 ? "completed" : "skipped"
    void answerSetupStep(
      {
        t,
        uid: () => user()?.uid,
        save: (body) => patch.mutate(body),
        delivered: (delivery) =>
          conversation.invalidateConversation(delivery.threadId || "main"),
      },
      {
        steps: { [SETUP_APPS_STEP]: resolution, messaging: resolution },
        then: ENCRYPTION_OFFER,
        where: "Setup chat › Chat apps",
        ifUnavailable: { encryption: "skipped" },
      }
    )
  }

  // None of them can be connected here (or the catalog could not be read):
  // there is nothing to ask, so the step is answered as not now and the
  // suggested agents come next, rather than leaving setup waiting on a card
  // that never shows. Effects rerun on every change; once is enough.
  let answeredEmpty = false
  createEffect(
    () =>
      open() &&
      (!chatConnectors() || connectors.isSuccess || connectors.isError) &&
      apps().length === 0,
    (nothingToOffer) => {
      if (!nothingToOffer || answeredEmpty) return
      answeredEmpty = true
      answer([])
    }
  )

  return (
    <Show when={open() && apps().length > 0}>
      <div class="mt-3" data-testid="messaging-apps-card">
        <ChatAppConnectionsCard
          apps={apps()}
          flag={FLAG_INBOX_FIRST_SETUP}
          title={t(msg("Your chat apps"))}
          footer={(connected) => (
            <div
              class="mt-4 flex flex-wrap gap-2"
              data-testid="messaging-apps-actions"
            >
              <Show
                when={connected().length > 0}
                fallback={
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="messaging-apps-skip"
                    onClick={() => answer([])}
                  >
                    <T>Not now</T>
                  </Button>
                }
              >
                <Button
                  type="button"
                  data-testid="messaging-apps-done"
                  onClick={() => answer(connected())}
                >
                  <T>Done</T>
                </Button>
              </Show>
            </div>
          )}
        />
      </div>
    </Show>
  )
}
