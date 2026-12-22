import { createEffect, Show } from "solid-js"
import { FLAG_INBOX_FIRST_SETUP } from "@/api/features"
import type { OnboardingStepResolution } from "@/api/onboardingProfile"
import { ChatAppConnectionsCard } from "@/components/chat-message/ChatAppConnectionsCard"
import { type ChatAppDiscoveryApp } from "@/components/chat-message/chatAppConnectionsCardProtocol"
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

const GOOGLE_SUPER: ChatAppDiscoveryApp = {
  slug: "googlesuper",
  name: "Google Super",
  source: "composio",
  connectionStatus: "available",
  connectUrl: "/connections/apps?connect=googlesuper&connectSource=composio",
}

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

const STARTER_APPS: ChatAppDiscoveryApp[] = [
  GOOGLE_SUPER,
  GMAIL,
  GOOGLE_CALENDAR,
]

const where = "Setup chat › Email & calendar"

export function connectedStarterCopy(
  steps: Readonly<Record<string, OnboardingStepResolution>>
): "super" | "both" | "calendar" | "gmail" | "unknown" {
  if (steps["inbox-googlesuper"] === "completed") return "super"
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
              <p class="text-sm text-muted-foreground">
                <T>
                  Google Super connects Gmail, Calendar, Drive and more through
                  Composio in one sign-in. For less access, choose just Gmail or
                  Calendar. You can skip this step.
                </T>
              </p>
              <ChatAppConnectionsCard
                apps={STARTER_APPS}
                flag={FLAG_INBOX_FIRST_SETUP}
                title={t(msg("Email & calendar"))}
                footer={(connected) => {
                  const recordedApps = new Set<string>()
                  // Record the grant that was actually verified. Super does
                  // not create standalone Gmail or Calendar connections.
                  createEffect(
                    () =>
                      connected().filter((app) =>
                        STARTER_APPS.some(
                          (starter) => starter.slug === app.slug
                        )
                      ),
                    (connectedApps) => {
                      if (connectedApps.length === 0) return
                      const extraSteps: Record<
                        string,
                        OnboardingStepResolution
                      > = {}
                      for (const app of connectedApps) {
                        if (recordedApps.has(app.slug)) continue
                        recordedApps.add(app.slug)
                        const step =
                          app.slug === "googlecalendar" ? "calendar" : app.slug
                        extraSteps["inbox-" + step] = "completed"
                      }
                      if (!decided) {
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
                        fallback={
                          <Show
                            when={connectedStarterCopy(steps()) === "super"}
                            fallback={<T>Your account is connected.</T>}
                          >
                            <T>Google Super is connected.</T>
                          </Show>
                        }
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
