import type { ChatProgressState } from "@/lib/chatProgress"

/** The things Pixel can act out; each one is an entry in activities.ts. */
export type PixelActivity =
  | "thinking"
  | "web"
  | "reading"
  | "writing"
  | "code"
  | "image"
  | "email"
  | "message"
  | "computer"
  | "workflow"
  | "question"

const BY_ICON: Record<string, PixelActivity> = {
  web: "web",
  perplexityai: "web",
  memory: "thinking",
  files: "reading",
  googledrive: "reading",
  googledocs: "reading",
  googlesheets: "reading",
  notion: "reading",
  image: "image",
  github: "code",
  workflow: "workflow",
  gmail: "email",
  slack: "message",
  discord: "message",
  telegram: "message",
  whatsapp: "message",
  signal: "message",
  messenger: "message",
  googlemessages: "message",
  groupme: "message",
}

/**
 * What Pixel should be seen doing for a progress update. Only what the backend
 * reported counts: with nothing to go on, Pixel is thinking.
 */
export function activityForProgress(
  progress: Pick<ChatProgressState, "phase" | "icons"> | undefined
): PixelActivity {
  switch (progress?.phase) {
    case "writing":
      return "writing"
    case "tools": {
      const known = progress.icons.find((icon) => Object.hasOwn(BY_ICON, icon))
      // Any other app is something Ditto operates, like a computer.
      return known ? BY_ICON[known] : "computer"
    }
    default:
      return "thinking"
  }
}
