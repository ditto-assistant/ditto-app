import { type Component, For, Match, onMount, Show, Switch } from "solid-js"
import { FLAG_NOTIFICATIONS } from "@/api/features"
import {
  dittoLiveActivityCapabilities,
  nativeNotificationPermission,
  refreshDittoLiveActivityCapabilities,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/components/NativeNotificationsController"
import { Button } from "@/components/ui/button"
import { Switch as SettingsSwitch } from "@/components/ui/switch"
import { Bell, Info, Settings2 } from "@/components/v2/V2AppIcons"
import {
  V2SettingsEmpty,
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"
import { useFeature } from "@/hooks/useFeatures"
import {
  NOTIFICATION_KINDS,
  useNotificationPreferences,
} from "@/hooks/useNotificationInbox"
import { msg, useT } from "@/i18n"
import {
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
  setLiquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { activityIslandPresentationMode } from "@/lib/activityIslandDevice"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import {
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"
import { isWebPushSupported } from "@/lib/webPush"

const notificationCopy = {
  turn_completed: {
    label: msg("Replies"),
    hint: msg("When a message finishes while you're somewhere else."),
  },
  agent_job_awaiting_approval: {
    label: msg("Agent tasks awaiting approval"),
    hint: msg("A Ditto Code plan is ready for your review."),
  },
  agent_job_completed: {
    label: msg("Agent tasks finished"),
    hint: msg("A Ditto Code task completed."),
  },
  agent_job_failed: {
    label: msg("Agent tasks failed"),
    hint: msg("A Ditto Code task stopped with an error."),
  },
  workflow_run_finished: {
    label: msg("Workflow runs"),
    hint: msg("A scheduled workflow finished a run."),
  },
  workflow_needs_you: {
    label: msg("Workflows waiting on you"),
    hint: msg("A workflow stopped to ask you a question or for your approval."),
  },
  workflow_draft_ready: {
    label: msg("Workflow drafts"),
    hint: msg("A workflow made from one of your chats is ready to review."),
  },
  friend_request: {
    label: msg("Friend requests"),
    hint: msg("Someone asked to connect."),
  },
  friend_accepted: {
    label: msg("Friend requests accepted"),
    hint: msg("Someone accepted your request."),
  },
  file_shared: {
    label: msg("Files shared with you"),
    hint: msg("Someone shared a file."),
  },
  folder_merge_suggested: {
    label: msg("File organization"),
    hint: msg("Ditto found a way to tidy your files."),
  },
  memory_merge_pending: {
    label: msg("Memory merges"),
    hint: msg("Duplicate memories are waiting for a decision."),
  },
  graph_transfer_requested: {
    label: msg("Workspace transfers"),
    hint: msg("Someone offered you ownership of a workspace."),
  },
  tool_approval_requested: {
    label: msg("Tool approvals"),
    hint: msg("A tool that changes or deletes things is waiting for you."),
  },
  agent_transfer_requested: {
    label: msg("Agent transfers"),
    hint: msg("Someone offered you ownership of an agent."),
  },
  error: {
    label: msg("Errors"),
    hint: msg("Problems Ditto ran into, kept so you can look at them later."),
  },
} as const

const notificationGroups = [
  { title: msg("Chat"), kinds: ["turn_completed"] },
  {
    title: msg("Tasks and workflows"),
    kinds: [
      "agent_job_awaiting_approval",
      "agent_job_completed",
      "agent_job_failed",
      "workflow_run_finished",
      "workflow_needs_you",
      "workflow_draft_ready",
      "tool_approval_requested",
    ],
  },
  { title: msg("People"), kinds: ["friend_request", "friend_accepted"] },
  {
    title: msg("Files and memory"),
    kinds: ["file_shared", "folder_merge_suggested", "memory_merge_pending"],
  },
  {
    title: msg("Workspace access"),
    kinds: ["graph_transfer_requested", "agent_transfer_requested"],
  },
  { title: msg("Errors"), kinds: ["error"] },
]

function nativeDeviceName(t: ReturnType<typeof useT>): string {
  if (isNativeIOSPlatform()) return t(msg("iPhone"))
  if (isNativeAndroidPlatform()) return t(msg("Android device"))
  return t(msg("device"))
}

function statusLabel(t: ReturnType<typeof useT>): string {
  switch (nativeNotificationPermission()) {
    case "granted":
      return t(msg("Allowed"))
    case "denied":
      if (!isNativePlatform()) {
        return t(
          msg(
            "Blocked. Allow notifications for Ditto in your browser or system settings."
          )
        )
      }
      return t(msg("Blocked in {{device}} settings"), {
        device: nativeDeviceName(t),
      })
    case "prompt":
      return t(msg("Not requested"))
    case "unavailable":
      return t(msg("Available in the iPhone and Android apps"))
  }
}

/**
 * Durable notification preferences plus native iOS delivery controls.
 *
 * The tab guards itself rather than relying on being hidden from the nav: a
 * deep link to /settings/notifications must not show controls for a feature the
 * caller doesn't have, and the nav filter alone can't stop that.
 */
const NotificationsTabContent: Component = () => {
  const t = useT()
  const enabled = useFeature(FLAG_NOTIFICATIONS)
  const { query, isEnabled, update } = useNotificationPreferences()
  const nativeIOS = isNativeIOSPlatform()
  const nativeApp = isNativePlatform()
  // The native apps, or an installed web app that supports push.
  const deviceNotifications = nativeApp || isWebPushSupported()

  onMount(() => {
    if (deviceNotifications) void refreshNativeNotificationPermission()
    if (nativeIOS) void refreshDittoLiveActivityCapabilities()
  })

  const toggle = (kind: string, next: boolean): void => {
    // A PARTIAL write: only this kind is sent, so toggling one switch can never
    // clobber a change made in another tab or on another device.
    update.mutate({ [kind]: next })
  }

  const enableNotifications = async (): Promise<void> => {
    const permission = await requestNativeNotificationPermission()
    if (permission === "denied") void openNativeAppSettings()
  }

  const previewLiquidAlert = (): void => {
    enqueueActivityIslandNotification({
      id: `notification-preview-${Date.now()}`,
      kind: "preview",
      eyebrow: "Ditto",
      title: "Your island is ready",
      body: "Important updates will flow from the top of your iPhone.",
    })
  }

  return (
    <V2SettingsPage>
      <V2SettingsIntro
        title={t(msg("Notifications"))}
        description={t(
          msg(
            "Choose how Ditto reaches you and what waits for you in the bell. Anything you turn off is never recorded at all."
          )
        )}
      />
      <Show
        when={enabled()}
        fallback={
          <V2SettingsEmpty
            title={t(msg("Notifications aren't enabled for your account yet"))}
            description={t(
              msg(
                "Ditto still shows in-app messages for things that happen while you're here."
              )
            )}
          />
        }
      >
        <V2SettingsGroup
          title={t(msg("Native delivery"))}
          description={
            nativeApp || !deviceNotifications
              ? t(
                  msg(
                    "Control alerts delivered by the native iPhone and Android apps."
                  )
                )
              : t(msg("Control alerts delivered to this installed app."))
          }
          action={
            <Show
              when={
                nativeIOS &&
                activityIslandPresentationMode() === "physical" &&
                liquidActivityIslandAlertsEnabled()
              }
            >
              <Button size="sm" variant="outline" onClick={previewLiquidAlert}>
                {t(msg("Preview liquid alert"))}
              </Button>
            </Show>
          }
        >
          <Show
            when={deviceNotifications}
            fallback={
              <V2SettingsRow
                icon={<Bell aria-hidden="true" />}
                title={t(msg("Push notifications"))}
                description={t(
                  msg(
                    "Push alerts are available in the Ditto iPhone and Android apps, and when you install Ditto from your browser. In this browser, updates stay in the in-app notification bell."
                  )
                )}
              />
            }
          >
            <V2SettingsRow
              icon={<Bell aria-hidden="true" />}
              title={t(msg("Device notifications"))}
              description={statusLabel(t)}
              action={
                <Show
                  when={
                    nativeApp || nativeNotificationPermission() !== "denied"
                  }
                >
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={nativeNotificationPermission() === "granted"}
                    onClick={() => {
                      if (nativeNotificationPermission() === "denied") {
                        void openNativeAppSettings()
                      } else {
                        void enableNotifications()
                      }
                    }}
                  >
                    {nativeNotificationPermission() === "denied"
                      ? t(msg("Open Settings"))
                      : nativeNotificationPermission() === "granted"
                        ? t(msg("Allowed"))
                        : t(msg("Enable"))}
                  </Button>
                </Show>
              }
            />
          </Show>
          <Show when={nativeIOS}>
            <V2SettingsRow
              icon={<Settings2 aria-hidden="true" />}
              title={t(msg("Live Activities"))}
              description={
                dittoLiveActivityCapabilities().supported
                  ? dittoLiveActivityCapabilities().enabled
                    ? t(
                        msg(
                          "Ongoing tasks can appear in the Dynamic Island and on the Lock Screen."
                        )
                      )
                    : t(msg("Live Activities are disabled in iOS Settings."))
                  : t(msg("Requires an ActivityKit-capable iPhone."))
              }
              action={
                <Show
                  when={
                    dittoLiveActivityCapabilities().supported &&
                    !dittoLiveActivityCapabilities().enabled
                  }
                >
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void openNativeAppSettings()}
                  >
                    {t(msg("Open Settings"))}
                  </Button>
                </Show>
              }
            />
          </Show>
          <Show
            when={nativeIOS && activityIslandPresentationMode() === "physical"}
          >
            <V2SettingsRow
              icon={<Info aria-hidden="true" />}
              title={t(msg("Liquid in-app alerts"))}
              description={t(
                msg(
                  "Grow alerts below the physical Dynamic Island while the app is open."
                )
              )}
              action={
                <SettingsSwitch
                  checked={liquidActivityIslandAlertsEnabled()}
                  aria-label={t(msg("Liquid in-app alerts"))}
                  onChange={setLiquidActivityIslandAlertsEnabled}
                />
              }
            />
          </Show>
        </V2SettingsGroup>

        <V2SettingsGroup title={t(msg("What to notify me about"))}>
          <Switch>
            <Match when={query.isError}>
              <V2SettingsRow
                tone="warning"
                role="alert"
                title={t(msg("Notification preferences unavailable"))}
                description={t(
                  msg(
                    "Ditto could not verify your saved choices, so no default state is shown."
                  )
                )}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="min-h-11"
                    onClick={() => void query.refetch()}
                  >
                    {t(msg("Try again"))}
                  </Button>
                }
              />
            </Match>
            <Match when={query.isPending}>
              <V2SettingsRow
                description={t(msg("Loading your preferences…"))}
              />
            </Match>
            <Match when={true}>
              <For each={notificationGroups}>
                {(group) => (
                  <section
                    class="v2-notification-category"
                    aria-label={t(group.title)}
                  >
                    <h3>{t(group.title)}</h3>
                    <For
                      each={NOTIFICATION_KINDS.filter((item) =>
                        group.kinds.includes(item.kind)
                      )}
                    >
                      {(item) => (
                        <V2SettingsRow
                          title={t(notificationCopy[item.kind].label)}
                          description={t(notificationCopy[item.kind].hint)}
                          action={
                            <SettingsSwitch
                              checked={isEnabled(item.kind)}
                              aria-label={t(notificationCopy[item.kind].label)}
                              onChange={(next) => toggle(item.kind, next)}
                              disabled={update.isPending}
                            />
                          }
                        />
                      )}
                    </For>
                  </section>
                )}
              </For>
            </Match>
          </Switch>
          <Show when={update.isError}>
            <V2SettingsRow
              tone="warning"
              role="alert"
              title={t(msg("Couldn't save that notification choice"))}
              description={t(
                msg(
                  "Your previous preference is still in effect. Try the switch again."
                )
              )}
            />
          </Show>
        </V2SettingsGroup>
      </Show>
    </V2SettingsPage>
  )
}

export default NotificationsTabContent
