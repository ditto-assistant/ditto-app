/** Where a message to Claude Desktop can go. Pure. */
import type { LauncherApp } from "./model"
import type { Group, Row } from "./view"

export type ClaudeTarget = "current" | "new"

/** Claude Desktop drops anything past this from a link. */
export const MAX_LINK_PROMPT = 14_336

export const isClaude = (app: LauncherApp) => app.name === "Claude"

export const claudeTab = (appId: string): Row["tab"] => ({
  label: "Send a prompt",
  action: { type: "write-claude", appId },
})

/** Why this message cannot go to Claude as it is, or "". */
export function claudeProblem(
  target: ClaudeTarget,
  text: string,
  files: number
): string {
  if (files > 0) return "Claude takes text only here. Remove the files to send."
  const over = text.trim().length - MAX_LINK_PROMPT
  return target === "new" && over > 0
    ? `${over.toLocaleString("en")} characters too long for a new chat`
    : ""
}

export function claudeGroup(appId: string, text: string, files: number): Group {
  const row = (target: ClaudeTarget, title: string, detail: string): Row => ({
    key: `claude:${target}`,
    title,
    detail: claudeProblem(target, text, files) || detail,
    icon: { type: "app", id: appId },
    kind: "Claude",
    action: { type: "send-claude", target },
  })
  return {
    label: "Send to",
    rows: [
      row("current", "Current conversation", "Whatever is open in Claude"),
      row("new", "New chat", "Fills it in. Press Enter in Claude to send"),
    ],
  }
}
