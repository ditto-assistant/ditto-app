import { For, Show } from "solid-js"
import { AI_DATA_CONSENT_PRIVACY_POLICY_URL } from "@/api/aiDataConsentPolicy"
import { AIDataConsentDetails } from "@/components/AIDataConsentDetails"
import { NativeDisclosure } from "@/components/onboarding/ConsentDisclosure"
import {
  ConsentAgreementLabel,
  ConsentStatement,
  ConsentStepLede,
  ConsentStepTitle,
} from "@/components/onboarding/consentStepCopy"
import SignupEmailChoices, {
  initialSignupEmailChoices,
} from "@/components/onboarding/SignupEmailChoices"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { T } from "@/i18n"
import type { AuthPageData } from "./contracts"
import { ConsentPublicError, ConsentRequestFields } from "./consentElements"
import TermsText from "./TermsText"

const linkClass =
  "rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * The app's Terms + AI processing step (WelcomeModal with `needsTerms` and
 * `chat`), as a server-rendered form: the same words and sections, with
 * native `<details>` and a required checkbox in place of the modal's script.
 * Shown when the backend refused a decision with `consent_required`
 * (DITTO-2792). Continue records consent and makes that decision again from
 * the replayed fields; Decline signs this account out, as in the app.
 */
export default function TermsConsent(props: { page: AuthPageData }) {
  const step = () => props.page.consentStep!
  return (
    <Card class="mx-auto w-full max-w-lg" data-testid="auth-terms-consent">
      <CardHeader class="text-center">
        <CardTitle>
          <h1 class="auth-title">
            <ConsentStepTitle />
          </h1>
        </CardTitle>
        <p class="mt-2 text-sm leading-6 text-muted-foreground">
          <ConsentStepLede />
        </p>
      </CardHeader>
      <CardContent class="space-y-4">
        <ConsentPublicError page={props.page} />
        <form method="post" action={step().action} class="space-y-4">
          <ConsentRequestFields page={props.page} />
          {/* Agreement is recorded only for the Terms shown here. */}
          <Show when={step().terms}>
            {(terms) => (
              <input type="hidden" name="terms_id" value={String(terms().id)} />
            )}
          </Show>
          <For each={step().replay}>
            {(entry) => (
              <input type="hidden" name={entry[0]} value={entry[1]} />
            )}
          </For>
          <div class="space-y-2" data-testid="auth-terms-consent-sections">
            <ConsentStatement id="auth-consent-statement" />
            <NativeDisclosure
              id="auth-full-terms"
              label={<T>Read the full Terms of Service</T>}
            >
              <Show
                when={step().terms}
                fallback={
                  <p class="p-4 text-sm text-muted-foreground">
                    <T>
                      The Terms of Service couldn't load. Check your connection
                      and try again.
                    </T>
                  </p>
                }
              >
                {(terms) => (
                  <div class="max-h-[min(40vh,22rem)] overflow-y-auto p-4">
                    <TermsText content={terms().content} />
                  </div>
                )}
              </Show>
            </NativeDisclosure>
            <NativeDisclosure
              id="auth-ai-details"
              label={<T>What gets sent to AI providers</T>}
            >
              <div class="p-4">
                <AIDataConsentDetails />
              </div>
            </NativeDisclosure>
            {/* Only a first acceptance can record signup choices. */}
            <Show when={step().firstAcceptance}>
              <NativeDisclosure
                id="auth-email-choices"
                label={<T>Emails from Ditto</T>}
              >
                <div class="px-4 pb-4">
                  {/* Choices are recorded only when they were shown. */}
                  <input type="hidden" name="email_choices_shown" value="yes" />
                  <SignupEmailChoices
                    value={initialSignupEmailChoices()}
                    name="email_updates"
                  />
                </div>
              </NativeDisclosure>
            </Show>
          </div>
          <div class="flex flex-col gap-2 border-t border-border pt-3">
            <label
              for="auth-consent"
              class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-1 py-1.5 text-[13px] leading-5 font-medium"
            >
              <input
                id="auth-consent"
                type="checkbox"
                name="consent_agreed"
                value="yes"
                required
                aria-describedby="auth-consent-statement"
                class="mt-0.5 h-4 w-4 shrink-0 accent-primary"
              />
              <span>
                <ConsentAgreementLabel />
              </span>
            </label>
            <p class="flex flex-wrap gap-x-3 pl-8 text-xs leading-5 text-muted-foreground">
              <a
                href="https://heyditto.ai/terms"
                target="_blank"
                rel="noopener noreferrer"
                class={linkClass}
              >
                <T>Terms of Service</T>
              </a>
              <a
                href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
                target="_blank"
                rel="noopener noreferrer"
                class={linkClass}
              >
                <T>Privacy Policy</T>
              </a>
            </p>
            <Button
              type="submit"
              size="lg"
              class="min-h-11 w-full"
              data-testid="auth-terms-continue"
            >
              <T>Continue</T>
            </Button>
            <button
              type="submit"
              formaction="/auth/logout"
              formnovalidate
              name="userID"
              value={props.page.session?.userID ?? ""}
              class="mx-auto min-h-10 rounded-md px-3 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* Auth styles give every button the inherited font, so the
                  app's small size goes on the label. */}
              <span class="text-xs">
                <T>Decline and sign out</T>
              </span>
            </button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
