import { createSignal, Show } from "solid-js"

import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"

const colors = [
  "#e17076",
  "#e8a43f",
  "#72ae59",
  "#51a8c7",
  "#697aca",
  "#aa79bd",
]

export function telegramAvatarInitial(title: string): string {
  return (
    Array.from(title)
      .find((character) => /\p{L}/u.test(character))
      ?.toLocaleUpperCase() ?? "?"
  )
}

export function telegramAvatarColor(threadId: string): string {
  let hash = 0
  for (const character of threadId)
    hash = (hash * 31 + character.codePointAt(0)!) >>> 0
  return colors[hash % colors.length]
}

/** One fixed-size tile for a Telegram photo or its colored initial. */
export function V2TelegramAvatar(props: {
  threadId: string | undefined
  title: string
  size: number
  enabled?: boolean
}) {
  const [lowResolutionUrl, setLowResolutionUrl] = createSignal<string | null>(
    null
  )
  const avatarUrl = useConnectorAvatar(() => {
    const threadId = props.threadId
    if (
      props.enabled === false ||
      !threadId ||
      !/^(user|chat|channel):/.test(threadId)
    )
      return undefined
    return (uid: string) =>
      `/api/v5/users/${uid}/connectors/telegram/avatars/${threadId}?cache=avatar-v2`
  })

  return (
    <span
      class="v2-telegram-avatar"
      style={{
        width: `${props.size}px`,
        height: `${props.size}px`,
        "font-size": `${Math.round(props.size * 0.5)}px`,
        background: telegramAvatarColor(props.threadId ?? props.title),
      }}
      aria-hidden="true"
    >
      {telegramAvatarInitial(props.title)}
      <Show when={avatarUrl() && avatarUrl() !== lowResolutionUrl()}>
        <img
          src={avatarUrl()!}
          alt=""
          width={props.size}
          height={props.size}
          onLoad={(event) => {
            // Telegram's stripped thumbnail is a tiny expanded JPEG. Do not
            // stretch it into a visibly blurred profile photo.
            if (
              event.currentTarget.naturalWidth < 128 ||
              event.currentTarget.naturalHeight < 128
            )
              setLowResolutionUrl(event.currentTarget.src)
          }}
          onError={(event) => setLowResolutionUrl(event.currentTarget.src)}
        />
      </Show>
    </span>
  )
}
