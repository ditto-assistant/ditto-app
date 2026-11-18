import { msg, useT } from "@/i18n"
import { retryTermsStatus } from "./conversationalOnboardingState"

/**
 * In a composer, while the account's Terms could not be read (DITTO-2776):
 * sends wait, the read is retried with backoff, and Retry reads it now.
 */
export default function TermsReadHint(props: { class?: string }) {
  const t = useT()
  return (
    <p role="status" data-testid="terms-read-hint" class={props.class}>
      {t(msg("We couldn't confirm your Terms. Retrying…"))}{" "}
      <button
        type="button"
        class="font-medium text-foreground underline underline-offset-2"
        onClick={() => retryTermsStatus()}
      >
        {t(msg("Retry"))}
      </button>
    </p>
  )
}
