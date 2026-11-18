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
 */
export function reportSetupWrite(
  write: Promise<unknown>,
  body: OnboardingProfilePatch,
  t: TranslateFn,
  copy: { operation: string; where: string }
): void {
  void write.catch((error: unknown) => {
    notifyError(error, t, {
      ...copy,
      onRetry: () =>
        reportSetupWrite(patchOnboardingProfile(body), body, t, copy),
    })
  })
}
