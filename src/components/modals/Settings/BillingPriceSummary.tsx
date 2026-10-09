import { type Component, createSignal, Show } from "solid-js"
import { type BillingPlan } from "@/api/billingResources"
import { Info } from "lucide-solid"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { msg, T, useT, Var } from "@/i18n"

const money = (value: number) => `$${value.toFixed(2)}`

/** A review of the selected contract, before Stripe quotes tax or proration. */
const BillingPriceSummary: Component<{
  compact?: boolean
  plan: BillingPlan
  seats: number
  creditUnitsPerUSD: number
}> = (props) => {
  const t = useT()
  const [infoOpen, setInfoOpen] = createSignal(false)
  const infoKeyDown = (event: KeyboardEvent) => {
    if (infoOpen() && event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      setInfoOpen(false)
    }
  }
  const extraSeats = () =>
    Math.max(0, props.seats - (props.plan.includedSeats ?? 1))
  const monthlyCents = () =>
    props.plan.perSeat
      ? props.plan.monthlyAmountCents * props.seats
      : props.plan.monthlyAmountCents +
        extraSeats() * (props.plan.additionalSeatAmountCents ?? 0)
  const recurring = () =>
    props.plan.purchaseType === "subscription" ||
    (props.plan.purchaseType === undefined &&
      (monthlyCents() > 0 ||
        (props.plan.resources.find((row) => row.resource === "inference")
          ?.included ?? 0) > 0))
  const included = () =>
    ((props.plan.resources.find(
      (row) =>
        row.resource === "inference" && row.quantityUnit === "credit_unit"
    )?.included ?? 0) *
      (props.plan.perSeat ? props.seats : 1) +
      (props.plan.perSeat
        ? 0
        : extraSeats() * (props.plan.additionalSeatCreditUnits ?? 0))) /
    props.creditUnitsPerUSD
  const storageQuota = () =>
    props.plan.capacities.find(
      (capacity) => capacity.resource === "managed_object_bytes"
    )?.limit
  const storageRate = () => {
    const rate = props.plan.resources.find(
      (row) => row.resource === "object_storage"
    )
    return rate && rate.rateQuantity > 0
      ? rate.creditUnitsPerQuantity /
          rate.rateQuantity /
          props.creditUnitsPerUSD
      : undefined
  }
  const storageInfo = () => (
    <>
      <Show when={props.plan.purchaseType === "deposit"}>
        <p>
          <Show when={storageQuota() !== undefined}>
            <T>
              <Var>{(storageQuota()! / 1_000_000_000).toLocaleString()}</Var> GB
              storage quota.
            </T>{" "}
          </Show>
          <T>
            <Var>
              {(
                (props.plan.includedRetentionBytes ?? 0) / 1_000_000_000
              ).toLocaleString()}
            </Var>{" "}
            GB of included storage. Additional storage requires funded credits
            and spending consent.
          </T>
        </p>
      </Show>
      <Show when={storageRate() !== undefined}>
        <p>
          <T>
            Storage above your included allowance:{" "}
            <Var>{money(storageRate()!)}</Var> of credits per GB-month, based on
            storage size and time.
          </T>
        </p>
      </Show>
    </>
  )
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
              <T>one time</T>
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
              <T>Monthly base</T>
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
          <div class="flex justify-between gap-4">
            <dt>
              <T>Included storage</T>
            </dt>
            <dd class="tabular-nums">
              {(
                (props.plan.includedRetentionBytes ?? 0) / 1_000_000_000
              ).toLocaleString()}{" "}
              GB
            </dd>
          </div>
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
                        <Var>{props.seats}</Var> seats ·{" "}
                        <Var>
                          {(
                            (props.plan.includedRetentionBytes ?? 0) /
                            1_000_000_000
                          ).toLocaleString()}
                        </Var>{" "}
                        GB
                      </T>
                    }
                  >
                    <T>
                      <Var>{props.seats}</Var> seat ·{" "}
                      <Var>
                        {(
                          (props.plan.includedRetentionBytes ?? 0) /
                          1_000_000_000
                        ).toLocaleString()}
                      </Var>{" "}
                      GB
                    </T>
                  </Show>
                }
              >
                <Show
                  when={props.seats === 1}
                  fallback={
                    <T>
                      <Var>{money(included())}</Var> of credits each month ·{" "}
                      <Var>{props.seats}</Var> seats ·{" "}
                      <Var>
                        {(
                          (props.plan.includedRetentionBytes ?? 0) /
                          1_000_000_000
                        ).toLocaleString()}
                      </Var>{" "}
                      GB
                    </T>
                  }
                >
                  <T>
                    <Var>{money(included())}</Var> of credits each month ·{" "}
                    <Var>{props.seats}</Var> seat ·{" "}
                    <Var>
                      {(
                        (props.plan.includedRetentionBytes ?? 0) / 1_000_000_000
                      ).toLocaleString()}
                    </Var>{" "}
                    GB
                  </T>
                </Show>
              </Show>
            }
          >
            <T>
              No monthly fee. Usage is prepaid; the deposit quote shows your net
              credits.
            </T>
          </Show>
        </p>
        <p class="text-xs text-muted-foreground">
          <T>
            Additional usage varies and requires funded credits and spending
            consent. Auto-top-up is opt-in.
          </T>
        </p>
      </Show>
      <Show
        when={props.compact}
        fallback={
          <div class="space-y-2 border-t bg-background/50 px-4 py-3 text-xs text-muted-foreground">
            <p>
              <T>
                Usage consumes credits at the quoted resource rate. Overages
                require funded credits and spending consent.
              </T>
            </p>
            {storageInfo()}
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
                <T>
                  Review the payment fee reserve, net credits and tax in the
                  deposit quote before paying.
                </T>
              </p>
            </Show>
            <p>
              <T>
                Buy credits manually or opt in to auto-top-up. This purchase
                does not enable auto-top-up.
              </T>
            </p>
          </div>
        }
      >
        <Popover
          placement="bottom-start"
          open={infoOpen()}
          onOpenChange={setInfoOpen}
        >
          <PopoverTrigger
            onKeyDown={infoKeyDown}
            class="inline-flex min-h-11 items-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Info class="size-4 shrink-0" aria-hidden="true" />
            <T>Storage pricing</T>
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent
              aria-label={t(msg("Storage pricing"))}
              onKeyDown={infoKeyDown}
              class="max-h-[70vh] w-72 max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto text-sm"
            >
              {storageInfo()}
              <a
                class="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
                href="https://heyditto.ai/pricing"
                target="_blank"
                rel="noopener noreferrer"
              >
                <T>Full pricing and billing terms</T>
              </a>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      </Show>
    </section>
  )
}

export default BillingPriceSummary
