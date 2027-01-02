import { createSignal } from "solid-js"
import { msg } from "@/i18n"
import { MUTED_PUSH_CATEGORIES_KEY } from "@/lib/deviceId"

/**
 * The categories an alert can be in. On Android each one is a notification
 * channel with its own switch in system settings. iOS and installed web apps
 * have no such switches, so Ditto's notification settings show them.
 *
 * The ids live on people's devices and on the server
 * (pkg/services/nativepush/categories.go in the backend): never rename one.
 */
export const PUSH_CATEGORIES = [
  {
    id: "ditto_approvals",
    label: msg("Approvals and questions"),
    hint: msg("A tool, task or workflow is waiting for you."),
    urgent: true,
  },
  {
    id: "ditto_problems",
    label: msg("Problems"),
    hint: msg("Failed or paused work, and apps to reconnect."),
    urgent: true,
  },
  {
    id: "ditto_replies",
    label: msg("Replies"),
    hint: msg("Ditto answered while you were somewhere else."),
    urgent: false,
  },
  {
    id: "ditto_tasks",
    label: msg("Finished tasks"),
    hint: msg("A Ditto Code task is done."),
    urgent: false,
  },
  {
    id: "ditto_workflows",
    label: msg("Workflow runs"),
    hint: msg("A scheduled workflow finished a run."),
    urgent: false,
  },
  {
    id: "ditto_people",
    label: msg("People and sharing"),
    hint: msg("Friend requests, shared files and ownership offers."),
    urgent: false,
  },
  {
    id: "ditto_suggestions",
    label: msg("Suggestions"),
    hint: msg("Ways to tidy your files and memories."),
    urgent: false,
  },
  {
    id: "ditto_updates",
    label: msg("Other updates"),
    hint: msg("Feedback you sent, and anything else."),
    urgent: false,
  },
] as const

export type PushCategoryID = (typeof PUSH_CATEGORIES)[number]["id"]

function readMuted(): PushCategoryID[] {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(MUTED_PUSH_CATEGORIES_KEY) ?? "[]"
    )
    if (!Array.isArray(stored)) return []
    return PUSH_CATEGORIES.map((category) => category.id).filter((id) =>
      stored.includes(id)
    )
  } catch {
    return []
  }
}

const [mutedPushCategories, setMuted] =
  createSignal<readonly PushCategoryID[]>(readMuted())

/** The categories switched off on this device. Always empty on Android. */
export { mutedPushCategories }

/** Keep the choice. Use setPushCategoryEnabled, which tells the server too. */
export function storeMutedPushCategories(
  muted: readonly PushCategoryID[]
): void {
  try {
    localStorage.setItem(MUTED_PUSH_CATEGORIES_KEY, JSON.stringify(muted))
  } catch (error) {
    console.warn("[notifications] Unable to store alert categories", error)
  }
  setMuted(muted)
}
