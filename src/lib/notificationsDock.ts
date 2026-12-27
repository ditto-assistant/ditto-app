import { createSignal } from "solid-js"

export interface NotificationsDock {
  /** Width of the stage the panel shares with the page. */
  available: number
  /** The width dragged to, shared with Chat details. */
  width: number | undefined
  resize: (width: number | undefined) => void
  /** The page makes room beside the panel, so using it leaves the panel open. */
  besidePage: boolean
}

/**
 * Set by the desktop shell while its side panel can dock. Notifications then
 * open as that same column; without it they hang from the header.
 */
export const [notificationsDock, setNotificationsDock] = createSignal<
  NotificationsDock | undefined
>()
