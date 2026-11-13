import StepFrame from "@/components/onboarding/StepFrame"
import { msg, T, useT } from "@/i18n"
import type { JSX } from "@solidjs/web"

/**
 * A clearly labelled sample of the readback for someone who cannot connect a
 * tool yet. Made-up data, never counted as their setup (sample_viewed only).
 */
export default function CrossToolSample(props: {
  eyebrow?: JSX.Element
  onConnect: () => void
  onLater: () => void
}) {
  const t = useT()
  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={t(msg("What it looks like once connected"))}
      lede={t(
        msg(
          "A sample with made-up data. Nothing here is from your account, and nothing was connected."
        )
      )}
      primary={{ label: <T>Connect a tool</T>, onClick: props.onConnect }}
      tertiary={{ label: <T>Finish later</T>, onClick: props.onLater }}
    >
      <figure
        class="rounded-2xl border border-dashed border-border p-4 sm:p-5"
        data-testid="cross-tool-sample"
      >
        <figcaption class="mb-4 inline-flex rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground">
          <T>Sample conversation</T>
        </figcaption>
        <div class="grid gap-3 text-sm">
          <p class="ml-auto max-w-[85%] rounded-2xl bg-muted px-3 py-2">
            <T>
              Use Ditto to find my project brief. What is the next step for my
              project?
            </T>
          </p>
          <p class="text-xs text-muted-foreground">
            <T>
              Claude searched Ditto memory and found: Project brief. Working on:
              Spring catalog launch. Decision made: Stripe Checkout, not a
              custom cart. Next step: Product page copy by Friday.
            </T>
          </p>
          <p class="max-w-[85%] rounded-2xl border border-border px-3 py-2">
            <T>
              Your next step is the product page copy, due Friday. You already
              chose Stripe Checkout, so the page can link straight to it.
            </T>
          </p>
        </div>
      </figure>
    </StepFrame>
  )
}
