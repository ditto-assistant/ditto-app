import { type Component, Show } from "solid-js"
import { type BillingPlan } from "@/api/billingResources"
import { T, Var } from "@/i18n"

const money = (value: number) =>
  Number.isFinite(value) ? `$${value.toFixed(2)}` : "—"

/** A review of the selected contract, before Stripe quotes tax or proration. */
const BillingPriceSummary: Component<{
  compact?: boolean
  plan: BillingPlan
  seats: number
  creditUnitsPerUSD: number
}> = (props) => {
  const extraSeats = () =>
    Math.max(0, props.seats - (props.plan.includedSeats ?? 1))
  const monthlyCents = () =>
    props.plan.monthlyAmountCents +
    extraSeats() * (props.plan.additionalSeatAmountCents ?? 0)
  const recurring = () => props.plan.purchaseType === "subscription"
  const included = () =>
    ((props.plan.resources.find(
      (row) =>
        row.resource === "inference" && row.quantityUnit === "credit_unit"
    )?.included ?? 0) +
      extraSeats() * (props.plan.additionalSeatCreditUnits ?? 0)) /
    props.creditUnitsPerUSD
  return (
    <section
      aria-label={`${props.plan.name} pricing summary`}
      class={
        props.compact
          ? "space-y-2"
          : "overflow-hidden rounded-lg border bg-muted/20"
      }
    >
      <div
        class={
          props.compact
            ? "flex items-baseline justify-between gap-4"
            : "flex items-baseline justify-between gap-4 border-b px-4 py-3"
        }
      >
        <h4 class="text-base font-semibold">
          <Show when={props.compact} fallback={props.plan.name}>
            <Show
              when={props.plan.purchaseType === "deposit"}
              fallback={
                <>
                  <Show when={recurring()} fallback={<T>No monthly fee</T>}>
                    <T>
                      <Var>{money(monthlyCents() / 100)}</Var> / month
                    </T>
                  </Show>
                </>
              }
            >
              {props.plan.depositAmountCents === undefined
                ? "—"
                : money(props.plan.depositAmountCents / 100)}{" "}
              <T>one-time deposit</T>
            </Show>
          </Show>
        </h4>
        <span class="text-xs text-muted-foreground">
          <T>Price before tax</T>
        </span>
      </div>
      <Show when={!props.compact}>
        <dl class="space-y-4 p-4 text-sm">
          <div class="flex justify-between gap-4">
            <dt>
              <T>Monthly total</T>
            </dt>
            <dd class="text-right font-medium tabular-nums">
              <Show when={recurring()} fallback={<T>No monthly fee</T>}>
                <T>
                  <Var>{money(monthlyCents() / 100)}</Var> / month
                </T>
              </Show>
            </dd>
          </div>
          <Show when={props.plan.purchaseType === "deposit"}>
            <div class="flex justify-between gap-4">
              <dt>
                <T>Initial credit purchase</T>
              </dt>
              <dd class="font-medium tabular-nums">
                {props.plan.depositAmountCents === undefined
                  ? "—"
                  : money(props.plan.depositAmountCents / 100)}
              </dd>
            </div>
          </Show>
          <Show when={recurring()}>
            <div class="flex justify-between gap-4">
              <dt>
                <T>Included usage each month</T>
              </dt>
              <dd class="text-right tabular-nums">
                <T>
                  <Var>{money(included())}</Var> of credits
                </T>
              </dd>
            </div>
            <div class="flex justify-between gap-4">
              <dt>
                <T>Licensed seats</T>
              </dt>
              <dd class="tabular-nums">{props.seats}</dd>
            </div>
          </Show>
          <div class="flex justify-between gap-4 border-t pt-4">
            <dt>
              <T>Additional usage</T>
            </dt>
            <dd class="text-right font-medium">
              <T>Varies with usage</T>
            </dd>
          </div>
        </dl>
      </Show>
      <Show when={props.compact}>
        <p class="text-sm text-muted-foreground">
          <Show
            when={props.plan.purchaseType === "deposit"}
            fallback={
              <Show
                when={recurring()}
                fallback={
                  <Show
                    when={props.seats === 1}
                    fallback={
                      <T>
                        <Var>{props.seats}</Var> seats
                      </T>
                    }
                  >
                    <T>
                      <Var>{props.seats}</Var> seat
                    </T>
                  </Show>
                }
              >
                <Show
                  when={props.seats === 1}
                  fallback={
                    <T>
                      <Var>{money(included())}</Var> of credits each month ·{" "}
                      <Var>{props.seats}</Var> seats
                    </T>
                  }
                >
                  <T>
                    <Var>{money(included())}</Var> of credits each month ·{" "}
                    <Var>{props.seats}</Var> seat
                  </T>
                </Show>
              </Show>
            }
          >
            <Show
              when={props.plan.depositAmountCents !== undefined}
              fallback={<T>No subscription or monthly fee.</T>}
            >
              <T>
                No subscription or monthly fee. Your{" "}
                <Var>{money((props.plan.depositAmountCents ?? 0) / 100)}</Var>{" "}
                deposit becomes{" "}
                <Var>{money((props.plan.depositAmountCents ?? 0) / 100)}</Var>{" "}
                of usage credits.
              </T>
            </Show>
            <Show when={props.plan.features.paidChatConnections}>
              {" "}
              <T>
                Slack, Telegram and other paid chat connections unlock once the
                deposit is paid.
              </T>
            </Show>
          </Show>
        </p>
        <p class="text-xs text-muted-foreground">
          <Show
            when={props.plan.purchaseType === "deposit"}
            fallback={
              <T>
                Usage beyond what is included comes from your credit balance.
                Automatic refills stay off unless you turn them on.
              </T>
            }
          >
            <T>
              Starting Flex asks you to authorize automatic refills. You set a
              monthly limit, which includes tax, and can turn refills off later
              in Plans & usage.
            </T>
          </Show>
        </p>
      </Show>
      <Show
        when={props.compact}
        fallback={
          <div class="space-y-2 border-t bg-background/50 px-4 py-3 text-xs text-muted-foreground">
            <p>
              <T>
                Usage consumes credits at the quoted resource rate. Overages use
                your existing purchased credits. Auto-top-up is optional.
              </T>
            </p>
            <Show
              when={props.plan.purchaseType === "deposit"}
              fallback={
                <p>
                  <T>
                    Stripe shows tax and any proration before payment. Taxes do
                    not add credits.
                  </T>
                </p>
              }
            >
              <p>
                <T>Check the credit amount and tax before paying.</T>
              </p>
            </Show>
            <p>
              <Show
                when={props.plan.purchaseType === "deposit"}
                fallback={
                  <T>
                    Buy credits manually or opt in to auto-top-up. This purchase
                    does not enable auto-top-up.
                  </T>
                }
              >
                <T>Automatic refills require your consent.</T>
              </Show>
            </p>
          </div>
        }
      >
        <a
          class="inline-flex min-h-11 items-center text-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href="https://heyditto.ai/pricing"
          target="_blank"
          rel="noopener noreferrer"
        >
          <T>Full pricing and billing terms</T>
        </a>
      </Show>
    </section>
  )
}

export default BillingPriceSummary
