import {
  FirebaseMessaging,
  Importance,
  Visibility,
} from "@capacitor-firebase/messaging"
import type { TranslateFn } from "@/i18n"
import { PUSH_CATEGORIES } from "@/lib/pushCategories"

/** Older versions had this channel and `ditto_updates`, and nothing else. */
const LEGACY_ATTENTION = "ditto_attention"
const LEGACY_UPDATES = "ditto_updates"

/**
 * Create a channel per alert category. Someone who turned off or silenced one
 * of the two old channels must not start hearing from the new ones, so a new
 * channel starts with the importance and vibration its old one has now.
 * Android ignores both for a channel that already exists.
 */
export async function createAndroidNotificationChannels(
  t: TranslateFn
): Promise<void> {
  const { channels } = await FirebaseMessaging.listChannels()
  const existing = new Map(channels.map((channel) => [channel.id, channel]))
  const settings = PUSH_CATEGORIES.map((category) => {
    const from =
      existing.get(category.id) ??
      existing.get(category.urgent ? LEGACY_ATTENTION : LEGACY_UPDATES)
    return {
      id: category.id,
      name: t(category.label),
      description: t(category.hint),
      // 0 is a channel that is off. The plugin's enum leaves it out.
      importance:
        from?.importance ??
        (category.urgent ? Importance.High : Importance.Default),
      vibration: from?.vibration ?? true,
      visibility: Visibility.Private,
    }
  })
  await Promise.all(
    settings.map((channel) => FirebaseMessaging.createChannel(channel))
  )
}

/**
 * Remove the old channel. Only once the server knows this device has the new
 * ones: until then it still sends alerts to this one.
 */
export async function removeLegacyAndroidChannel(): Promise<void> {
  await FirebaseMessaging.deleteChannel({ id: LEGACY_ATTENTION })
}
