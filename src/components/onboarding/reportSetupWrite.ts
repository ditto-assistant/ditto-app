import {
  type OnboardingProfilePatch,
  patchOnboardingProfile,
} from "@/api/onboardingProfile"
import type { TranslateFn } from "@/i18n"
import { notifyError } from "@/lib/errors"

/**
 * A setup answer's write to the server, reported if it fails (DITTO-2778).
 *
 * The write is optimistic: this browser's mirror keeps the answer, so the
 * setup chat moves on either way. The server's record is what setup
 * reminders and other devices read, though, so a refused write says so, with
 * a retry that sends the same answer again (straight to the API: the mirror
 * already has it, and the chat that asked may be gone by then).
 *
 * - The answer belongs to the account that gave it: a retry pressed after an
 *   account switch sends nothing, rather than writing it to the new account.
 * - One notice per kind of answer: a failed retry updates it in place instead
 *   of stacking another.
 */
export function reportSetupWrite(
  write: Promise<unknown>,
  body: OnboardingProfilePatch,
  t: TranslateFn,
  copy: { operation: string; where: string },
  account: { uid: string | undefined; current: () => string | undefined }
): void {
  void write.catch((error: unknown) => {
    notifyError(error, t, {
      ...copy,
      id: `setup-write:${copy.where}`,
      onRetry: () => {
        if (!account.uid || account.current() !== account.uid) return
        reportSetupWrite(patchOnboardingProfile(body), body, t, copy, account)
      },
    })
  })
}
