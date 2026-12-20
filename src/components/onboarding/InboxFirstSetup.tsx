import { createEffect, Show } from "solid-js"
import { FLAG_INBOX_FIRST_SETUP } from "@/api/features"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import {
  ChatAppConnectionsCard,
  type ChatAppDiscoveryApp,
} from "@/components/chat-message/ChatAppConnectionsCard"
import { BrandIcon } from "@/components/shell/Brand"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { SETUP_APPS_STEP } from "@/lib/conversationalOnboarding"
import { useSetupSteps } from "./conversationalOnboardingState"
import { reportSetupWrite } from "./reportSetupWrite"
import { notifyError } from "@/lib/errors"

const GMAIL: ChatAppDiscoveryApp = {
  slug: "gmail",
  name: "Gmail",
  source: "composio",
  connectionStatus: "available",
  connectUrl: "/connections/apps?connect=gmail&connectSource=composio",
}

const GOOGLE_CALENDAR: ChatAppDiscoveryApp = {
  slug: "googlecalendar",
  name: "Google Calendar",
  source: "composio",
  connectionStatus: "available",
  connectUrl: "/connections/apps?connect=googlecalendar&connectSource=composio",
}

const STARTER_APPS: ChatAppDiscoveryApp[] = [GMAIL, GOOGLE_CALENDAR]

const where = "Setup chat › Email & calendar"

export function connectedStarterCopy(
  steps: Readonly<Record<string, OnboardingStepResolution>>
): "both" | "calendar" | "gmail" | "unknown" {
  const hasGmail = steps["inbox-gmail"] === "completed"
  const hasCalendar = steps["inbox-calendar"] === "completed"
  if (hasGmail && hasCalendar) return "both"
  if (hasCalendar) return "calendar"
  if (hasGmail) return "gmail"
  return "unknown"
}

/** Save the connector decision and move to Main. A verified connection
 * offers a scan separately. */
export default function InboxFirstSetup() {
  const t = useT()
  const { user } = useAuth()
  const steps = useSetupSteps()
  const patch = usePatchOnboardingProfile()
  const surfaces = useSurfaceCoordinator()
  const answer = (): "connected" | "declined" | null => {
    const inbox = steps().inbox
    if (inbox === "completed") return "connected"
    if (inbox === "skipped") return "declined"
    return null
  }

  // This write ends onboarding. Setup-only cards are invalid afterwards.
  // The verified connection owns the optional scan question.
  let decided = false
  const finish = (steps: Record<string, OnboardingStepResolution>) => {
    const uid = user()?.uid
    if (!uid || decided) return
    decided = true
    const save = async () => {
      if (user()?.uid !== uid) return
      try {
        await patch.mutate({ completed: true, steps })
      } catch (error) {
        if (user()?.uid === uid)
          notifyError(error, t, {
            operation: t(msg("Couldn't save your answer")),
            where,
            onRetry: () => void save(),
          })
        return
      }
      if (user()?.uid === uid) surfaces.openMainAgent()
    }
    void save()
  }

  return (
    <>
      <div class="ditto-welcome__group" data-testid="setup-inbox">
        <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
        <div
          class={["ditto-welcome__bubbles", { "is-wide": answer() === null }]}
        >
          <p
            class={["ditto-welcome__bubble", { "is-last": answer() !== null }]}
          >
            <T>Thanks! Can I help with your email or calendar?</T>
          </p>
          <Show when={answer() === null}>
            <div class="ditto-welcome__attachment">
              <ChatAppConnectionsCard
                apps={STARTER_APPS}
                flag={FLAG_INBOX_FIRST_SETUP}
                title={t(msg("Email & calendar"))}
                footer={(connected) => {
                  let answeredOnce = false
                  const recordedApps = new Set<string>()
                  // Connecting either Gmail or Google Calendar answers this
                  // step and moves setup on automatically; connecting the
                  // second app later still records its step without sending a
                  // duplicate completion.
                  createEffect(
                    () =>
                      connected().filter(
                        (app) =>
                          app.slug === "gmail" || app.slug === "googlecalendar"
                      ),
                    (connectedApps) => {
                      if (connectedApps.length === 0) return
                      const extraSteps: Record<
                        string,
                        OnboardingStepResolution
                      > = {}
                      if (
                        connectedApps.some((app) => app.slug === "gmail") &&
                        !recordedApps.has("gmail")
                      ) {
                        recordedApps.add("gmail")
                        extraSteps["inbox-gmail"] = "completed"
                      }
                      if (
                        connectedApps.some(
                          (app) => app.slug === "googlecalendar"
                        ) &&
                        !recordedApps.has("googlecalendar")
                      ) {
                        recordedApps.add("googlecalendar")
                        extraSteps["inbox-calendar"] = "completed"
                      }
                      if (!answeredOnce) {
                        answeredOnce = true
                        finish({
                          [SETUP_APPS_STEP]: "completed",
                          inbox: "completed",
                          ...extraSteps,
                        })
                        return
                      }
                      if (Object.keys(extraSteps).length > 0) {
                        const uid = user()?.uid
                        if (uid) {
                          const body = { steps: extraSteps }
                          reportSetupWrite(
                            patch.mutate(body),
                            body,
                            t,
                            {
                              operation: t(msg("Couldn't save your answer")),
                              where,
                            },
                            { uid, current: () => user()?.uid }
                          )
                        }
                      }
                    }
                  )
                  return (
                    <div
                      class="ditto-welcome__actions mt-4"
                      data-testid="setup-inbox-actions"
                    >
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="setup-inbox-decline"
                        onClick={() => finish({ inbox: "skipped" })}
                      >
                        <T>No, I'm good</T>
                      </Button>
                    </div>
                  )
                }}
              />
            </div>
          </Show>
        </div>
      </div>

      <Show when={answer() === "declined"}>
        <div class="ditto-welcome__reply" data-testid="setup-inbox-answer">
          <p class="ditto-welcome__bubble is-user is-last">
            <T>No, I'm good</T>
          </p>
        </div>
      </Show>
      <Show when={answer() === "connected"}>
        <div class="ditto-welcome__group" data-testid="setup-inbox-connected">
          <span class="ditto-welcome__avatar" role="img" aria-label="Ditto" />
          <div class="ditto-welcome__bubbles">
            <p class="ditto-welcome__bubble is-last">
              <BrandIcon name="check" size={16} />{" "}
              <Show
                when={connectedStarterCopy(steps()) === "calendar"}
                fallback={
                  <Show
                    when={connectedStarterCopy(steps()) === "both"}
                    fallback={
                      <Show
                        when={connectedStarterCopy(steps()) === "gmail"}
                        fallback={<T>Your account is connected.</T>}
                      >
                        <T>Gmail is connected.</T>
                      </Show>
                    }
                  >
                    <T>Gmail and Google Calendar are connected.</T>
                  </Show>
                }
              >
                <T>Google Calendar is connected.</T>
              </Show>
            </p>
          </div>
        </div>
      </Show>
    </>
  )
}
