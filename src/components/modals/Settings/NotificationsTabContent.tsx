import { type Component, For, Show } from "solid-js"
import { FLAG_NOTIFICATIONS } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"
import {
  NOTIFICATION_KINDS,
  useNotificationPreferences,
} from "@/hooks/useNotificationInbox"
import DittoSwitch from "@/components/brand/DittoSwitch"
import {
  V2SettingsEmpty,
  V2SettingsGroup,
  V2SettingsIntro,
  V2SettingsPage,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"

/**
 * Per-kind mutes for the notification inbox.
 *
 * The tab guards itself rather than relying on being hidden from the nav: a
 * deep link to /settings/notifications must not show controls for a feature the
 * caller doesn't have, and the nav filter alone can't stop that.
 */
const NotificationsTabContent: Component = () => {
  const enabled = useFeature(FLAG_NOTIFICATIONS)
  const { query, isEnabled, update } = useNotificationPreferences()

  const toggle = (kind: string, next: boolean): void => {
    // A PARTIAL write: only this kind is sent, so toggling one switch can never
    // clobber a change made in another tab or on another device.
    update.mutate({ [kind]: next })
  }

  return (
    <V2SettingsPage>
      <V2SettingsIntro
        title="Notifications"
        description="Choose what waits for you in the bell. Anything you turn off is never recorded at all. It isn't hidden from you after the fact."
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
        <V2SettingsGroup title="What to notify me about">
          <Show
            when={!query.isPending}
            fallback={<V2SettingsRow description="Loading your preferences…" />}
          >
            <For each={NOTIFICATION_KINDS}>
              {(item) => (
                <V2SettingsRow
                  title={item.label}
                  description={item.hint}
                  // `action`, not `children`: the content slot is a
                  // `flex: 1 1 auto` column meant for blocks, which stretches a
                  // switch across the whole row. The action slot is `flex: none`
                  // and centred, which is what a compact control wants.
                  action={
                    <DittoSwitch
                      checked={isEnabled(item.kind)}
                      label={item.label}
                      onChange={(next) => toggle(item.kind, next)}
                      disabled={update.isPending}
                    />
                  }
                />
              )}
            </For>
          </Show>
        </V2SettingsGroup>
      </Show>
    </V2SettingsPage>
  )
}

export default NotificationsTabContent
