import { UserRound, UsersRound } from "lucide-solid"
import { createEffect, createSignal, Show } from "solid-js"

import { fetchConnectorAvatar } from "@/api/connectors"

/** The WhatsApp peer's photo, with a people-shaped fallback for missing photos. */
export function V2WhatsAppConversationAvatar(props: {
  threadId: string | undefined
  threadKind: string | undefined
  enabled: boolean
}) {
  const [avatarUrl, setAvatarUrl] = createSignal<string | null>(null)
  const [anchor, setAnchor] = createSignal<HTMLSpanElement>()
  const [visible, setVisible] = createSignal(false)

  createEffect(
    () => ({ element: anchor(), enabled: props.enabled }),
    ({ element, enabled }) => {
      if (!enabled || !element) {
        setVisible(false)
        return
      }
      if (typeof IntersectionObserver === "undefined") {
        setVisible(true)
        return
      }
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) {
            setVisible(true)
            observer.disconnect()
          }
        },
        { rootMargin: "160px" }
      )
      observer.observe(element)
      return () => observer.disconnect()
    }
  )

  createEffect(
    () => ({
      threadId: props.threadId,
      enabled: props.enabled,
      visible: visible(),
    }),
    ({ threadId, enabled, visible }) => {
      if (
        !enabled ||
        !visible ||
        !threadId ||
        !/^[^/]+@(s\.whatsapp\.net|lid|g\.us)$/.test(threadId)
      ) {
        setAvatarUrl(null)
        return
      }

      setAvatarUrl(null)
      const abort = new AbortController()
      let cancelled = false
      let current: string | null = null
      void fetchConnectorAvatar(
        (uid) =>
          `/api/v5/users/${uid}/connectors/whatsapp/avatars/${encodeURIComponent(threadId)}`,
        abort.signal
      )
        .then((result) => {
          if (result.err) return
          current = URL.createObjectURL(result.ok)
          if (cancelled) URL.revokeObjectURL(current)
          else setAvatarUrl(current)
        })
        .catch(() => {
          // A cancelled row or unavailable photo keeps the DM/group fallback.
        })
      return () => {
        cancelled = true
        abort.abort()
        if (current) URL.revokeObjectURL(current)
      }
    }
  )

  return (
    <span ref={setAnchor} style={{ display: "inline-flex", flex: "none" }}>
      <Show
        when={avatarUrl()}
        fallback={
          props.threadKind === "group" ? (
            <UsersRound size={17} aria-hidden="true" />
          ) : (
            <UserRound size={17} aria-hidden="true" />
          )
        }
      >
        <img
          src={avatarUrl() ?? undefined}
          alt=""
          width={17}
          height={17}
          style={{ "border-radius": "50%", "object-fit": "cover" }}
        />
      </Show>
    </span>
  )
}
