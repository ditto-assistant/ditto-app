import { T } from "@/i18n"

// The words of the Terms + AI processing consent step. The app's welcome
// modal and the auth site's consent step (apps/auth, DITTO-2792) both render
// these, so what a person agrees to reads the same on either.

/** The step's heading. */
export function ConsentStepTitle() {
  return <T>Meet Ditto</T>
}

/** The line under the heading when the step is only the consent. */
export function ConsentStepLede() {
  return (
    <T>
      One assistant that remembers you and works in the apps you use. Agree
      below and Ditto will help you connect them.
    </T>
  )
}

/** What the checkbox agrees to, in full. */
export function ConsentStatement(props: { id: string }) {
  return (
    <div
      id={props.id}
      class="rounded-xl border border-border p-3.5 text-[13px] leading-5 text-muted-foreground"
    >
      <T>
        I agree to the Terms of Service and consent to Ditto sending my
        messages, uploads, voice data, and relevant app context to Ditto and
        selected AI providers to provide the service, as described here.
      </T>
      <span class="mt-1 block">
        <T>Continuing also confirms you're 18 or older.</T>
      </span>
    </div>
  )
}

/** The checkbox's own label. */
export function ConsentAgreementLabel() {
  return (
    <T>
      I agree to the Terms of Service and to AI processing, and I'm 18 or older.
    </T>
  )
}
