/**
 * Clipboard-read consent for the Ditto desktop window.
 *
 * Chromium asks the session permission handler for `clipboard-read` when the
 * renderer calls `navigator.clipboard.readText()` (the live computer panel's
 * Paste button does this on click). Electron has no built-in prompt, so a
 * handler that returns `false` makes Paste fail with no way for the user to
 * fix it. Instead, the desktop app asks once with a native dialog and keeps
 * an "Allow" answer for the rest of the app run. A "Don't Allow" answer is not
 * remembered, so the next Paste click asks again rather than leaving the user
 * stuck.
 *
 * Callers must only route trusted, main-frame Ditto requests here; every
 * other origin is denied before this module is reached.
 */

export type ClipboardReadPrompt<Requester> = (
  requester: Requester
) => Promise<boolean>

export interface ClipboardReadConsent<Requester> {
  /** Permission check: true only after the user allowed reads this run. */
  isGranted(): boolean
  /** Permission request: resolves the user's answer, prompting if needed. */
  request(requester: Requester): Promise<boolean>
}

export function createClipboardReadConsent<Requester>(
  prompt: ClipboardReadPrompt<Requester>
): ClipboardReadConsent<Requester> {
  let granted = false
  let pending: Promise<boolean> | null = null

  return {
    isGranted: () => granted,
    request: (requester) => {
      if (granted) return Promise.resolve(true)
      // Coalesce concurrent requests (double clicks) into one dialog.
      if (pending) return pending
      pending = prompt(requester)
        .catch(() => false)
        .then((allowed) => {
          if (allowed) granted = true
          return allowed
        })
        .finally(() => {
          pending = null
        })
      return pending
    },
  }
}

export const CLIPBOARD_READ_PROMPT_COPY = {
  title: "Allow clipboard access",
  message: "Allow Ditto to paste from your clipboard?",
  detail:
    "Ditto reads your clipboard only when you press Paste, and sends the text straight to the field you chose. You can change your mind by restarting Ditto.",
  buttons: ["Don’t Allow", "Allow"],
} as const
