/** Sending what was typed in the bar to Claude Desktop. */
import { spawn } from "node:child_process"
import type { ClaudeTarget } from "./claudeView"

const BUNDLE_ID = "com.anthropic.claudefordesktop"
/** The helper gives up sooner than this on its own. */
const TIMEOUT_MS = 15_000

/** Documented to open a new chat with the message filled in, never sent. */
const newChatLink = (text: string) =>
  `claude://claude.ai/new?q=${encodeURIComponent(text)}`

/** What went wrong, by the code the Mac helper answers with. */
const PROBLEMS: Record<string, string> = {
  permission: "Allow Ditto in Accessibility settings, then press Enter again",
  "not-running": "Claude isn’t open. New chat opens it.",
  "no-composer": "No conversation is open in Claude. Try New chat.",
  draft: "That conversation already has an unsent draft",
  "lost-focus": "Claude lost focus, so this wasn’t sent.",
}
/** Past the point where trying again could send it twice. */
const UNSURE = "It’s in Claude, but may not have sent. Check there first."

export interface ClaudeOptions {
  /** The Mac helper that can press keys in another app. */
  helper: string
  openExternal: (url: string) => Promise<void>
  /** Asks macOS to let Ditto type in other apps when it may not yet. */
  allowed: (ask: boolean) => boolean
  run?: typeof runHelper
}

export type ClaudeOutcome =
  | { sent: true }
  | { sent: false; problem: string; needsPermission?: true }

/** The message goes in on stdin: arguments are visible to every process. */
export function runHelper(helper: string, text: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(helper, ["prompt", BUNDLE_ID], {
      stdio: ["pipe", "pipe", "ignore"],
      timeout: TIMEOUT_MS,
    })
    let output = ""
    child.stdout.on("data", (data: Buffer) => (output += data.toString()))
    child.stdin.on("error", () => {})
    child.once("error", () => resolve("failed"))
    child.once("close", (code, signal) => {
      // Stopped part way, nobody knows how far it got.
      if (signal) return resolve("unsure")
      try {
        const { result } = JSON.parse(output) as { result?: unknown }
        resolve(typeof result === "string" ? result : "failed")
      } catch {
        resolve("failed")
      }
    })
    child.stdin.end(text)
  })
}

export async function sendToClaude(
  target: ClaudeTarget,
  text: string,
  options: ClaudeOptions
): Promise<ClaudeOutcome> {
  if (target === "new") {
    try {
      await options.openExternal(newChatLink(text))
      return { sent: true }
    } catch {
      return { sent: false, problem: "Claude could not be opened." }
    }
  }
  if (!options.allowed(false)) {
    options.allowed(true)
    return {
      sent: false,
      problem: PROBLEMS.permission,
      needsPermission: true,
    }
  }
  const result = await (options.run ?? runHelper)(options.helper, text)
  if (result === "sent") return { sent: true }
  if (result === "unsure") return { sent: false, problem: UNSURE }
  return {
    sent: false,
    problem: PROBLEMS[result] ?? "That didn’t reach Claude. Try again.",
  }
}
