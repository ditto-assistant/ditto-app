import { UserRound, UsersRound } from "lucide-solid"
import { createEffect, createSignal, Show } from "solid-js"

import { useConnectorAvatar } from "@/hooks/useConnectorAvatar"

/** The WhatsApp peer's photo, with a people-shaped fallback for missing photos. */
export function WhatsAppConversationAvatar(props: {
  threadId: string | undefined
  threadKind: string | undefined
  enabled: boolean
}) {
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

  // Every row for the same peer shares one authenticated fetch, and a peer the
  // backend says has no photo is not asked for again this session.
  const avatarUrl = useConnectorAvatar(
    () => {
      const threadId = props.threadId
      if (
        !props.enabled ||
        !visible() ||
        !threadId ||
        !/^[^/]+@(s\.whatsapp\.net|lid|g\.us)$/.test(threadId)
      )
        return undefined
      return (uid: string) =>
        `/api/v5/users/${uid}/connectors/whatsapp/avatars/${encodeURIComponent(threadId)}`
      // The backend caches a WhatsApp photo, present or absent, for an hour.
    },
    { revalidateMs: 60 * 60_000 }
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
