import { createSignal, Show } from "solid-js"

import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import ConnectorLogo, {
  hasConnectorBrand,
} from "@/components/connectors/ConnectorLogo"
import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"
import { isSafeDiscordCDNURL } from "@/lib/discordMedia"

export type ExternalChatAvatarSource = {
  /** Lowercased chat-app id (`telegram`, `discord`, `groupme`, …). */
  provider: string | undefined
  /** Brand key for the app icon; falls back to the provider. */
  logoKey: string | undefined
  /**
   * Where the conversation's own photo comes from: an authenticated avatar
   * route (a builder taking the uid) or a stored `/api/` path. Undefined when
   * this conversation has no photo source, so the app icon is shown.
   */
  photo: string | ((uid: string) => string) | undefined
  /** Telegram serves a tiny stripped thumbnail; drop it rather than blur it. */
  minPhotoSize: number
  /**
   * Revalidation interval for the shared avatar cache entry, matching the
   * sidebar's consumer of the same URL (WhatsApp photos are cached an hour).
   */
  revalidateMs?: number
}

const metadataString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined

/**
 * Resolve what an external chat row shows, in the order DITTO-2380 asks for:
 * the person's or group's photo when the connector can serve one, otherwise
 * the chat app's own icon. The photo routes are the ones the sidebar rows use
 * (TelegramAvatar, WhatsAppConversationAvatar, GroupMeAvatar), so search and
 * the sidebar fetch — and cache — the same image.
 */
export function externalChatAvatarSource(
  session: Pick<Session, "metadata"> | undefined,
  agent?: Pick<ChatAgent, "metadata"> | undefined
): ExternalChatAvatarSource {
  const metadata = session?.metadata
  const provider = (
    metadataString(metadata?.provider) ??
    metadataString(agent?.metadata.provider)
  )?.toLowerCase()
  const logoKey =
    metadataString(metadata?.logoKey) ??
    metadataString(agent?.metadata.logoKey) ??
    provider
  const threadId = metadataString(metadata?.threadId)
  const stored = metadataString(metadata?.avatarUrl)

  let photo: ExternalChatAvatarSource["photo"]
  let minPhotoSize = 0
  let revalidateMs: number | undefined
  if (
    provider === "telegram" &&
    threadId &&
    /^(user|chat|channel):/.test(threadId)
  ) {
    photo = (uid) =>
      `/api/v5/users/${uid}/connectors/telegram/avatars/${threadId}?cache=avatar-v2`
    minPhotoSize = 128
  } else if (
    provider === "whatsapp" &&
    threadId &&
    /^[^/]+@(s\.whatsapp\.net|lid|g\.us)$/.test(threadId)
  ) {
    photo = (uid) =>
      `/api/v5/users/${uid}/connectors/whatsapp/avatars/${encodeURIComponent(threadId)}`
    // The backend caches a WhatsApp photo, present or absent, for an hour.
    revalidateMs = 60 * 60_000
  } else if (stored?.startsWith("/api/")) {
    // GroupMe and any other connector that stores its conversation photo.
    photo = stored
  } else if (provider === "discord") {
    const guildAvatar = metadataString(metadata?.guildAvatarUrl)
    if (isSafeDiscordCDNURL(stored)) {
      photo = stored
    } else if (isSafeDiscordCDNURL(guildAvatar)) {
      photo = guildAvatar
    }
  }
  return { provider, logoKey, photo, minPhotoSize, revalidateMs }
}

/**
 * True when the row can show something better than the bot chip: a photo, or
 * a chat app with its own logo. MCP sources and unbranded connectors keep the
 * chip rather than a generic chat glyph.
 */
export function hasExternalChatIdentity(source: ExternalChatAvatarSource) {
  return Boolean(
    source.photo ||
    hasConnectorBrand(source.logoKey) ||
    hasConnectorBrand(source.provider)
  )
}

/**
 * An external conversation's face: its photo with the app's icon as a corner
 * badge, or the app's icon alone when there is no photo. Either way the app is
 * visible, so a Telegram DM never looks like a Discord or GroupMe chat.
 */
export function ExternalChatAvatar(props: {
  source: ExternalChatAvatarSource
  size: number
}) {
  const [rejected, setRejected] = createSignal<string | null>(null)
  const photoUrl = useConnectorAvatar(() => props.source.photo, {
    revalidateMs: props.source.revalidateMs,
  })
  const shownPhoto = () => {
    const url = photoUrl()
    return url && url !== rejected() ? url : null
  }
  const badge = () => Math.max(10, Math.round(props.size * 0.5))
  return (
    <span
      class="external-chat-avatar relative inline-flex shrink-0 items-center justify-center"
      data-testid="external-chat-avatar"
      data-provider={props.source.provider ?? ""}
      data-avatar={shownPhoto() ? "photo" : "app"}
      style={{ width: `${props.size}px`, height: `${props.size}px` }}
      aria-hidden="true"
    >
      <Show
        when={shownPhoto()}
        fallback={
          <ConnectorLogo
            logoKey={props.source.logoKey}
            provider={props.source.provider}
            size={Math.round(props.size * 0.62)}
            decorative
          />
        }
      >
        {(url) => (
          <>
            <img
              src={url()}
              alt=""
              width={props.size}
              height={props.size}
              class="h-full w-full rounded-full object-cover"
              onLoad={(event) => {
                const min = props.source.minPhotoSize
                if (
                  min &&
                  (event.currentTarget.naturalWidth < min ||
                    event.currentTarget.naturalHeight < min)
                )
                  setRejected(event.currentTarget.src)
              }}
              onError={(event) => setRejected(event.currentTarget.src)}
            />
            <Show
              when={
                hasConnectorBrand(props.source.logoKey) ||
                hasConnectorBrand(props.source.provider)
              }
            >
              <span
                class="absolute -bottom-0.5 -right-0.5 inline-flex items-center justify-center rounded-full bg-background p-px"
                data-testid="external-chat-avatar-badge"
                style={{ width: `${badge()}px`, height: `${badge()}px` }}
              >
                <ConnectorLogo
                  logoKey={props.source.logoKey}
                  provider={props.source.provider}
                  size={badge() - 2}
                  decorative
                />
              </span>
            </Show>
          </>
        )}
      </Show>
    </span>
  )
}
