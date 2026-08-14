import { onMount, Show } from "solid-js"
import { Bell, CheckCircle2, Info, Settings2 } from "@/components/v2/V2AppIcons"
import {
  dittoLiveActivityCapabilities,
  nativeNotificationPermission,
  nativeNotificationRegistrationState,
  refreshDittoLiveActivityCapabilities,
  refreshNativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/components/NativeNotificationsController"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import {
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
  setLiquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import { isNativeIOSPlatform } from "@/lib/platform"

function statusLabel(): string {
  switch (nativeNotificationPermission()) {
    case "granted":
      return "Allowed"
    case "denied":
      return "Blocked in iOS Settings"
    case "prompt":
      return "Not requested"
    case "unavailable":
      return "Available in the native iPhone app"
  }
}

function registrationLabel(): string {
  switch (nativeNotificationRegistrationState()) {
    case "registered":
      return "This iPhone is connected"
    case "registering":
      return "Connecting this iPhone"
    case "error":
      return "Ditto could not register this iPhone yet"
    case "idle":
      return "Waiting for notification access"
  }
}

function SettingsRow(props: {
  icon: typeof Bell
  title: string
  description: string
  children?: import("solid-js").JSX.Element
}) {
  const Icon = props.icon
  return (
    <div class="flex min-h-20 items-start gap-3 border-b px-4 py-4 last:border-b-0">
      <span class="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
        <Icon class="h-4 w-4" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="flex min-h-9 items-start justify-between gap-3">
          <span class="min-w-0">
            <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
            <p class="mt-0.5 text-sm leading-5 text-muted-foreground">
              {props.description}
            </p>
          </span>
          {props.children}
        </div>
      </div>
    </div>
  )
}

export default function NotificationsTabContent() {
  const nativeIOS = isNativeIOSPlatform()

  onMount(() => {
    void refreshNativeNotificationPermission()
    void refreshDittoLiveActivityCapabilities()
  })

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
    <div class="space-y-6 p-4">
      <header class="space-y-1 px-1">
        <h2 class="text-lg font-semibold text-foreground">Notifications</h2>
        <p class="max-w-2xl text-sm leading-5 text-muted-foreground">
          Keep track of shared files and ongoing Ditto work without leaving your
          current screen.
        </p>
      </header>

      <Card class="overflow-hidden rounded-xl border bg-card py-0 shadow-sm">
        <CardContent class="px-0">
          <SettingsRow
            icon={Bell}
            title="iPhone notifications"
            description={statusLabel()}
          >
            <Show when={nativeIOS}>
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
          </SettingsRow>

          <SettingsRow
            icon={CheckCircle2}
            title="Device connection"
            description={registrationLabel()}
          />

          <SettingsRow
            icon={Settings2}
            title="Live Activities"
            description={
              dittoLiveActivityCapabilities().supported
                ? dittoLiveActivityCapabilities().enabled
                  ? "Ongoing tasks can appear in the Dynamic Island and on the Lock Screen."
                  : "Live Activities are disabled in iOS Settings."
                : "Requires an ActivityKit-capable iPhone."
            }
          >
            <Show
              when={
                nativeIOS &&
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
          </SettingsRow>

          <SettingsRow
            icon={Info}
            title="Liquid in-app alerts"
            description="Grow alerts below the physical Dynamic Island or Ditto's software island while the app is open."
          >
            <Switch
              checked={liquidActivityIslandAlertsEnabled()}
              disabled={!nativeIOS}
              aria-label="Liquid in-app alerts"
              onChange={setLiquidActivityIslandAlertsEnabled}
            />
          </SettingsRow>
        </CardContent>
      </Card>

      <Show when={nativeIOS && liquidActivityIslandAlertsEnabled()}>
        <Button variant="outline" onClick={previewLiquidAlert}>
          Preview liquid alert
        </Button>
      </Show>
    </div>
  )
}
