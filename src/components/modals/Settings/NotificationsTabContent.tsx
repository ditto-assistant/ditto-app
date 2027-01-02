import {
  type Component,
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import {
  ignoreHeldEnter,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import {
  dittoLiveActivityCapabilities,
  nativeNotificationPermission,
  refreshDittoLiveActivityCapabilities,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/components/NativeNotificationsController"
import { Button } from "@/components/ui/button"
import { Switch as SettingsSwitch } from "@/components/ui/switch"
import { Bell, Info, Settings2 } from "@/components/shell/AppIcons"
import {
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import {
  NOTIFICATION_KINDS,
  useNotificationPreferences,
} from "@/hooks/useNotificationInbox"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import {
  openAndroidNotificationSettings,
  openNativeAppSettings,
} from "@/lib/nativeAppSettings"
import {
  mutedPushCategories,
  PUSH_CATEGORIES,
  type PushCategoryID,
} from "@/lib/pushCategories"
import { pushDeviceUID, setPushCategoryEnabled } from "@/lib/pushDevice"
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
  workflow_needs_you_in_chat: {
    label: msg("Workflow questions in chats"),
    hint: msg(
      "When a workflow you started in a chat stops to ask you something. Off unless you turn it on."
    ),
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
  connector_reconnect_required: {
    label: msg("App reconnections"),
    hint: msg("When an app needs you to reconnect."),
  },
  workflow_needs_you: {
    label: msg("Workflows waiting on you"),
    hint: msg("A workflow stopped to ask you a question or for your approval."),
  },
  workflow_paused: {
    label: msg("Workflows paused"),
    hint: msg(
      "When your workflows and event hooks pause because credits ran out or a spending limit was reached."
    ),
  },
  workflow_paused_email: {
    label: msg("Workflows paused, by email"),
    hint: msg("An email with the steps to get your workflows running again."),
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
  feedback_status_changed: {
    label: msg("Feedback updates"),
    hint: msg("When the Ditto team starts on or fixes something you reported."),
  },
  error: {
    label: msg("Errors"),
    hint: msg("Problems Ditto ran into, kept so you can look at them later."),
  },
} as const

const notificationGroups = [
  {
    title: msg("Chat"),
    kinds: ["turn_completed", "workflow_needs_you_in_chat"],
  },
  {
    title: msg("Tasks and workflows"),
    kinds: [
      "agent_job_awaiting_approval",
      "agent_job_completed",
      "agent_job_failed",
      "workflow_run_finished",
      "workflow_needs_you",
      "workflow_paused",
      "workflow_paused_email",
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
  { title: msg("Apps"), kinds: ["connector_reconnect_required"] },
  { title: msg("Feedback"), kinds: ["feedback_status_changed"] },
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
  const { query, isEnabled, update } = useNotificationPreferences()
  const nativeIOS = isNativeIOSPlatform()
  const nativeApp = isNativePlatform()
  // The native apps, or an installed web app that supports push.
  const deviceNotifications = nativeApp || isWebPushSupported()

  onSettled(() => {
    if (deviceNotifications) void refreshNativeNotificationPermission()
    if (nativeIOS) void refreshDittoLiveActivityCapabilities()
  })

  // Disabling the switches during a save blurs the focused input. Wait for
  // re-enable, then return only if the user has not focused another control.
  let savingSwitch: HTMLInputElement | undefined
  let cancelRestore: (() => void) | undefined
  onCleanup(() => cancelRestore?.())
  createEffect(
    () => update.isPending,
    (pending) => {
      if (pending || !savingSwitch) return
      const target = savingSwitch
      savingSwitch = undefined
      cancelRestore = scheduleRestoreFocusIfDropped(
        () => (target.closest("[hidden], [inert]") ? undefined : target),
        { preventScroll: true }
      )
    }
  )

  // Retrying replaces the button with progress, then a fresh button or switches.
  let retryGroup: Element | null = null
  createEffect(
    () => query.isPending || query.isRefetching,
    (pending) => {
      if (pending || !retryGroup) return
      const group = retryGroup
      retryGroup = null
      cancelRestore?.()
      cancelRestore = scheduleRestoreFocusIfDropped(() => {
        if (group.closest("[hidden], [inert]")) return
        return group.querySelector<HTMLElement>(
          '[role="alert"] button, [role="switch"]'
        )
      })
    }
  )

  const toggle = (kind: keyof typeof notificationCopy, next: boolean): void => {
    cancelRestore?.()
    const active = document.activeElement
    savingSwitch =
      active instanceof HTMLInputElement &&
      active.getAttribute("role") === "switch" &&
      active.getAttribute("aria-label") === t(notificationCopy[kind].label)
        ? active
        : undefined
    // A PARTIAL write: only this kind is sent, so toggling one switch can never
    // clobber a change made in another tab or on another device.
    update.mutate({ [kind]: next })
  }

  const auth = useAuth()
  const [savingCategories, setSavingCategories] = createSignal(0)
  const [categoryFailed, setCategoryFailed] = createSignal(false)
  const toggleCategory = async (
    id: PushCategoryID,
    enabled: boolean
  ): Promise<void> => {
    setSavingCategories((count) => count + 1)
    setCategoryFailed(false)
    try {
      await setPushCategoryEnabled(auth.user()?.uid ?? "", id, enabled)
    } catch (error) {
      console.warn("[notifications] Unable to save an alert category", error)
      setCategoryFailed(true)
    } finally {
      setSavingCategories((count) => count - 1)
    }
  }

  const enableNotifications = async (): Promise<void> => {
    const permission = await requestNativeNotificationPermission()
    if (permission === "denied") void openNativeAppSettings()
  }

  const previewDrawerNotification = (): void => {
    toast.info(t(msg("Notifications appear here")), {
      id: "notification-preview",
      description: t(
        msg(
          "Important updates stay in Notifications so you can return to them."
        )
      ),
      duration: 6000,
    })
  }

  return (
    <SettingsPage>
      <SettingsIntro
        title={t(msg("Notifications"))}
        description={t(
          msg(
            "Choose how Ditto reaches you and what waits for you in the bell. Anything you turn off is never recorded at all."
          )
        )}
      />
      <SettingsGroup title={t(msg("In-app notifications"))}>
        <SettingsRow
          icon={<Info aria-hidden="true" />}
          title={t(msg("Top drawer"))}
          description={t(
            msg(
              "Messages, updates, and confirmations appear below the app header."
            )
          )}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={previewDrawerNotification}
            >
              {t(msg("Preview notification"))}
            </Button>
          }
        />
      </SettingsGroup>
      <SettingsGroup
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
      >
        <Show
          when={deviceNotifications}
          fallback={
            <SettingsRow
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
          <SettingsRow
            icon={<Bell aria-hidden="true" />}
            title={t(msg("Device notifications"))}
            description={statusLabel(t)}
            action={
              <Show
                when={nativeApp || nativeNotificationPermission() !== "denied"}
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
        <Show when={isNativeAndroidPlatform()}>
          <SettingsRow
            icon={<Settings2 aria-hidden="true" />}
            title={t(msg("Alert categories"))}
            description={t(
              msg(
                "Silence or turn off replies, workflow runs and other alerts one by one in Android settings."
              )
            )}
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => void openAndroidNotificationSettings()}
              >
                {t(msg("Open Settings"))}
              </Button>
            }
          />
        </Show>
        <Show when={nativeIOS}>
          <SettingsRow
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
      </SettingsGroup>

      {/* Android has these switches in its own settings. Elsewhere the server
          keeps the choice, so it has to know the device first. */}
      <Show
        when={
          deviceNotifications &&
          !isNativeAndroidPlatform() &&
          nativeNotificationPermission() === "granted" &&
          pushDeviceUID() !== "" &&
          pushDeviceUID() === auth.user()?.uid
        }
      >
        <SettingsGroup
          title={t(msg("Alerts on this device"))}
          description={t(
            msg(
              "Turn off alerts you don't want on this device. They still wait for you in the bell."
            )
          )}
        >
          <For each={PUSH_CATEGORIES}>
            {(category) => (
              <SettingsRow
                title={t(category.label)}
                description={t(category.hint)}
                action={
                  <SettingsSwitch
                    checked={!mutedPushCategories().includes(category.id)}
                    aria-label={t(msg("{{category}} on this device"), {
                      category: t(category.label),
                    })}
                    aria-busy={savingCategories() > 0}
                    onChange={(next) => void toggleCategory(category.id, next)}
                  />
                }
              />
            )}
          </For>
          <Show when={categoryFailed()}>
            <SettingsRow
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
        </SettingsGroup>
      </Show>

      <SettingsGroup title={t(msg("What to notify me about"))}>
        <Switch>
          <Match when={query.isError}>
            <SettingsRow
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
                  onKeyDown={ignoreHeldEnter}
                  onClick={(event) => {
                    retryGroup =
                      event.detail === 0 &&
                      event.currentTarget === document.activeElement
                        ? event.currentTarget.closest(".settings-group")
                        : null
                    void query.refetch()
                  }}
                >
                  {t(msg("Try again"))}
                </Button>
              }
            />
          </Match>
          <Match when={query.isPending}>
            <SettingsRow
              role="status"
              description={t(msg("Loading your preferences…"))}
            />
          </Match>
          <Match when={true}>
            <For each={notificationGroups}>
              {(group) => (
                <section
                  class="notification-category"
                  aria-label={t(group.title)}
                >
                  <h3>{t(group.title)}</h3>
                  <For
                    each={NOTIFICATION_KINDS.filter((item) =>
                      group.kinds.includes(item.kind)
                    )}
                  >
                    {(item) => (
                      <SettingsRow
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
          <SettingsRow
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
      </SettingsGroup>
    </SettingsPage>
  )
}

export default NotificationsTabContent
