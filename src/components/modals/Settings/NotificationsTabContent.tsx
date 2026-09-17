import { type Component, For, Match, onMount, Show, Switch } from "solid-js"
import { FLAG_NOTIFICATIONS } from "@/api/features"
import {
  dittoLiveActivityCapabilities,
  nativeNotificationPermission,
  nativeNotificationRegistrationState,
  refreshDittoLiveActivityCapabilities,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/components/NativeNotificationsController"
import { Button } from "@/components/ui/button"
import { Switch as SettingsSwitch } from "@/components/ui/switch"
import { Bell, CheckCircle2, Info, Settings2 } from "@/components/v2/V2AppIcons"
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
import {
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
  setLiquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import {
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"

function nativeDeviceName(): string {
  if (isNativeIOSPlatform()) return "iPhone"
  if (isNativeAndroidPlatform()) return "Android device"
  return "device"
}

function statusLabel(): string {
  switch (nativeNotificationPermission()) {
    case "granted":
      return "Allowed"
    case "denied":
      return `Blocked in ${nativeDeviceName()} settings`
    case "prompt":
      return "Not requested"
    case "unavailable":
      return "Available in the native iPhone and Android apps"
  }
}

function registrationLabel(): string {
  switch (nativeNotificationRegistrationState()) {
    case "registered":
      return `This ${nativeDeviceName()} is connected`
    case "registering":
      return `Connecting this ${nativeDeviceName()}`
    case "error":
      return `Ditto could not register this ${nativeDeviceName()} yet`
    case "idle":
      return "Waiting for notification access"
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
  const enabled = useFeature(FLAG_NOTIFICATIONS)
  const { query, isEnabled, update } = useNotificationPreferences()
  const nativeIOS = isNativeIOSPlatform()
  const nativeApp = isNativePlatform()

  onMount(() => {
    void refreshNativeNotificationPermission()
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
        title="Notifications"
        description="Choose how Ditto reaches you and what waits for you in the bell. Anything you turn off is never recorded at all."
      />
      <Show
        when={enabled()}
        fallback={
          <V2SettingsEmpty
            title="Notifications aren't enabled for your account yet"
            description="Ditto still shows in-app messages for things that happen while you're here."
          />
        }
      >
        <V2SettingsGroup
          title="Native delivery"
          description="Control alerts delivered by the native iPhone and Android apps."
          action={
            <Show when={nativeIOS && liquidActivityIslandAlertsEnabled()}>
              <Button size="sm" variant="outline" onClick={previewLiquidAlert}>
                Preview liquid alert
              </Button>
            </Show>
          }
        >
          <V2SettingsRow
            icon={<Bell aria-hidden="true" />}
            title="Device notifications"
            description={statusLabel()}
            action={
              <Show when={nativeApp}>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (nativeNotificationPermission() === "denied") {
                      void openNativeAppSettings()
                    } else {
                      void enableNotifications()
                    }
                  }}
                >
                  {nativeNotificationPermission() === "denied"
                    ? "Open Settings"
                    : nativeNotificationPermission() === "granted"
                      ? "Allowed"
                      : "Enable"}
                </Button>
              </Show>
            }
          />
          <V2SettingsRow
            icon={<CheckCircle2 aria-hidden="true" />}
            title="Device connection"
            description={registrationLabel()}
          />
          <Show when={nativeIOS}>
            <V2SettingsRow
              icon={<Settings2 aria-hidden="true" />}
              title="Live Activities"
              description={
                dittoLiveActivityCapabilities().supported
                  ? dittoLiveActivityCapabilities().enabled
                    ? "Ongoing tasks can appear in the Dynamic Island and on the Lock Screen."
                    : "Live Activities are disabled in iOS Settings."
                  : "Requires an ActivityKit-capable iPhone."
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
                    Open Settings
                  </Button>
                </Show>
              }
            />
            <V2SettingsRow
              icon={<Info aria-hidden="true" />}
              title="Liquid in-app alerts"
              description="Grow alerts below the physical Dynamic Island or Ditto's software island while the app is open."
              action={
                <SettingsSwitch
                  checked={liquidActivityIslandAlertsEnabled()}
                  aria-label="Liquid in-app alerts"
                  onChange={setLiquidActivityIslandAlertsEnabled}
                />
              }
            />
          </Show>
        </V2SettingsGroup>

        <V2SettingsGroup title="What to notify me about">
          <Switch>
            <Match when={query.isError}>
              <V2SettingsRow
                tone="warning"
                role="alert"
                title="Notification preferences unavailable"
                description="Ditto could not verify your saved choices, so no default state is shown."
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="min-h-11"
                    onClick={() => void query.refetch()}
                  >
                    Try again
                  </Button>
                }
              />
            </Match>
            <Match when={query.isPending}>
              <V2SettingsRow description="Loading your preferences…" />
            </Match>
            <Match when={true}>
              <For each={NOTIFICATION_KINDS}>
                {(item) => (
                  <V2SettingsRow
                    title={item.label}
                    description={item.hint}
                    action={
                      <SettingsSwitch
                        checked={isEnabled(item.kind)}
                        aria-label={item.label}
                        onChange={(next) => toggle(item.kind, next)}
                        disabled={update.isPending}
                      />
                    }
                  />
                )}
              </For>
            </Match>
          </Switch>
          <Show when={update.isError}>
            <V2SettingsRow
              tone="warning"
              role="alert"
              title="Couldn't save that notification choice"
              description="Your previous preference is still in effect. Try the switch again."
            />
          </Show>
        </V2SettingsGroup>
      </Show>
    </V2SettingsPage>
  )
}

export default NotificationsTabContent
