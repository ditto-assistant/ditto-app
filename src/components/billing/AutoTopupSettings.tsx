import { useQueryClient } from "@tanstack/solid-query"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import {
  AUTOTOPUP_AMOUNT_MAX_CENTS,
  AUTOTOPUP_AMOUNT_MIN_CENTS,
  AUTOTOPUP_BUDGET_MAX_CENTS,
  AUTOTOPUP_BUDGET_MIN_CENTS,
  AUTOTOPUP_THRESHOLD_MAX_CENTS,
  AUTOTOPUP_THRESHOLD_MIN_CENTS,
  type AutoTopupConfigUpdate,
  createCheckoutSession,
  updateAutoTopupConfig,
} from "@/api/v5/billing"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { track } from "@/lib/analytics"
import { hasPayAsYouGoSetup as billingHasPayAsYouGoSetup } from "@/lib/billing-state"
import { formatCentsAsUsd, parseUsdToCents } from "@/lib/money"

const DEFAULT_AMOUNT_CENTS = 500 // $5
const DEFAULT_THRESHOLD_CENTS = 200 // $2
const DEFAULT_BUDGET_CENTS = 2000 // $20

interface RangeFieldProps {
  label: string
  helpText: string
  valueCents: () => number
  setValueCents: (cents: number) => void
  minCents: number
  maxCents: number
  step?: number
  disabled?: boolean
  errorText?: () => string | null
}

const RangeField: Component<RangeFieldProps> = (props) => {
  const valueAsUsd = () => (props.valueCents() / 100).toFixed(2)
  return (
    <label class="flex flex-col gap-1 text-sm">
      <span class="font-medium text-foreground">{props.label}</span>
      <div class="relative">
        <span class="absolute inset-y-0 left-3 flex items-center text-muted-foreground">
          $
        </span>
        <Input
          type="number"
          inputMode="decimal"
          step={String((props.step ?? 100) / 100)}
          min={String(props.minCents / 100)}
          max={String(props.maxCents / 100)}
          value={valueAsUsd()}
          disabled={props.disabled}
          onInput={(e) => {
            const cents = parseUsdToCents(e.currentTarget.value)
            if (cents !== null) props.setValueCents(cents)
          }}
          class="pl-7"
        />
      </div>
      <span class="text-xs text-muted-foreground">{props.helpText}</span>
      <Show when={props.errorText?.()}>
        <span class="text-xs text-destructive">{props.errorText?.()}</span>
      </Show>
    </label>
  )
}

interface AutoTopupSettingsProps {
  /** Hide the title/description so it embeds cleanly inside another card. */
  embedded?: boolean
}

/**
 * Auto-topup configuration form.
 *
 * Reads current state from `useUser().billing` (already part of the user
 * profile) and saves via the v5 PATCH `/billing/autotopup` endpoint. When the
 * user toggles auto-topup on without a Dodo payment method, we send them
 * through Dodo checkout to set one up.
 */
const AutoTopupSettings: Component<AutoTopupSettingsProps> = (props) => {
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  const [enabled, setEnabled] = createSignal(false)
  const [amountCents, setAmountCents] = createSignal(DEFAULT_AMOUNT_CENTS)
  const [thresholdCents, setThresholdCents] = createSignal(
    DEFAULT_THRESHOLD_CENTS
  )
  const [budgetCents, setBudgetCents] = createSignal(DEFAULT_BUDGET_CENTS)
  const [saving, setSaving] = createSignal(false)
  const [settingUpPayment, setSettingUpPayment] = createSignal(false)

  // Hydrate from user profile when it loads (and on every refresh).
  createEffect(() => {
    if (userQuery.isLoading) return
    const billing = userQuery.data?.billing
    if (!billing) return
    setEnabled(billing.autoTopupEnabled && billingHasPayAsYouGoSetup(billing))
    setAmountCents(billing.autoTopupAmountCents || DEFAULT_AMOUNT_CENTS)
    setThresholdCents(
      billing.autoTopupThresholdCents || DEFAULT_THRESHOLD_CENTS
    )
    setBudgetCents(billing.autoTopupMonthlyBudgetCents || DEFAULT_BUDGET_CENTS)
  })

  const billing = () => userQuery.data?.billing
  const hasPayAsYouGoSetup = () => billingHasPayAsYouGoSetup(billing())
  const isSetupIncomplete = () =>
    !!billing()?.autoTopupEnabled && !hasPayAsYouGoSetup()
  const autoTopupSupported = () => !!billing()?.autoTopupSupported
  const monthlySpentCents = () => billing()?.autoTopupMonthlySpentCents ?? 0
  const spentPercent = createMemo(() => {
    const cap = budgetCents()
    if (cap <= 0) return 0
    return Math.min(100, Math.round((monthlySpentCents() / cap) * 100))
  })

  const amountError = createMemo(() => {
    const v = amountCents()
    if (v < AUTOTOPUP_AMOUNT_MIN_CENTS || v > AUTOTOPUP_AMOUNT_MAX_CENTS) {
      return `Must be between ${formatCentsAsUsd(AUTOTOPUP_AMOUNT_MIN_CENTS)} and ${formatCentsAsUsd(AUTOTOPUP_AMOUNT_MAX_CENTS)}.`
    }
    return null
  })
  const thresholdError = createMemo(() => {
    const v = thresholdCents()
    if (
      v < AUTOTOPUP_THRESHOLD_MIN_CENTS ||
      v > AUTOTOPUP_THRESHOLD_MAX_CENTS
    ) {
      return `Must be between ${formatCentsAsUsd(AUTOTOPUP_THRESHOLD_MIN_CENTS)} and ${formatCentsAsUsd(AUTOTOPUP_THRESHOLD_MAX_CENTS)}.`
    }
    return null
  })
  const budgetError = createMemo(() => {
    const v = budgetCents()
    if (v < AUTOTOPUP_BUDGET_MIN_CENTS || v > AUTOTOPUP_BUDGET_MAX_CENTS) {
      return `Must be between ${formatCentsAsUsd(AUTOTOPUP_BUDGET_MIN_CENTS)} and ${formatCentsAsUsd(AUTOTOPUP_BUDGET_MAX_CENTS)}.`
    }
    return null
  })
  const hasErrors = createMemo(
    () => !!(amountError() || thresholdError() || budgetError())
  )

  const handleToggle = (next: boolean) => {
    if (next && !autoTopupSupported()) {
      toast.error("Auto-topup is not available for this billing provider.")
      return
    }
    if (next && !hasPayAsYouGoSetup()) {
      void startPaymentSetup()
      return
    }
    setEnabled(next)
  }

  const startPaymentSetup = async () => {
    if (hasErrors()) {
      toast.error("Fix validation errors before setting up payments.")
      return
    }
    setSettingUpPayment(true)
    try {
      const session = await createCheckoutSession(
        amountCents(),
        "auto_topup_setup"
      )
      track("billing", {
        action: "autotopup_setup_checkout",
        amount_cents: String(amountCents()),
        provider: session.provider,
      })
      window.location.href = session.checkoutUrl
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to start checkout."
      )
      setSettingUpPayment(false)
    }
  }

  const persist = async (overrides?: AutoTopupConfigUpdate) => {
    if (!autoTopupSupported()) {
      toast.error("Auto-topup is not available for this billing provider.")
      return
    }
    if (hasErrors()) {
      toast.error("Fix validation errors before saving.")
      return
    }
    setSaving(true)
    const payload: AutoTopupConfigUpdate = {
      enabled: overrides?.enabled ?? enabled(),
      amountCents: overrides?.amountCents ?? amountCents(),
      thresholdCents: overrides?.thresholdCents ?? thresholdCents(),
      monthlyBudgetCents: overrides?.monthlyBudgetCents ?? budgetCents(),
    }
    try {
      const result = await updateAutoTopupConfig(payload)
      track("billing", {
        action: "autotopup_save",
        enabled: String(result.enabled),
      })
      // Reflect canonical server values back into local state.
      setEnabled(result.enabled)
      setAmountCents(result.amountCents)
      setThresholdCents(result.thresholdCents)
      setBudgetCents(result.monthlyBudgetCents)
      // Bust the user profile cache so other surfaces refresh.
      const uid = authUser()?.uid
      if (uid) {
        await queryClient.invalidateQueries({ queryKey: ["user", uid] })
      }
      toast.success("Auto-topup updated.")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to update auto-topup."
      )
      // Revert to last server snapshot on failure.
      const billing = userQuery.data?.billing
      if (billing) {
        setEnabled(
          billing.autoTopupEnabled && billingHasPayAsYouGoSetup(billing)
        )
        setAmountCents(billing.autoTopupAmountCents)
        setThresholdCents(billing.autoTopupThresholdCents)
        setBudgetCents(billing.autoTopupMonthlyBudgetCents)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div class="flex flex-col gap-4">
      <Show when={!props.embedded}>
        <div>
          <h3 class="text-base font-semibold text-foreground">Auto-topup</h3>
          <p class="mt-1 text-sm text-muted-foreground">
            Keep credits flowing in the background. Turn it off anytime to pay
            manually.
          </p>
        </div>
      </Show>

      <div class="rounded-md border p-3 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="font-medium text-foreground text-sm">
            Auto-topup{" "}
            <Show
              when={isSetupIncomplete()}
              fallback={
                <Show when={enabled()} fallback="off">
                  on
                </Show>
              }
            >
              setup incomplete
            </Show>
          </div>
          <p class="text-xs text-muted-foreground">
            <Show
              when={autoTopupSupported()}
              fallback="Manual credit top-ups are available for this account."
            >
              <Show
                when={hasPayAsYouGoSetup()}
                fallback={
                  <Show
                    when={isSetupIncomplete()}
                    fallback="Set up payments with Dodo checkout to enable auto-topup."
                  >
                    Finish setting up payments before auto-topup can run.
                  </Show>
                }
              >
                We'll use your Dodo payment method when your balance gets low.
              </Show>
            </Show>
          </p>
        </div>
        <Switch
          checked={enabled()}
          onChange={handleToggle}
          aria-label="Enable auto-topup"
          disabled={saving() || settingUpPayment() || !autoTopupSupported()}
        />
      </div>

      <div class="grid gap-3 md:grid-cols-3">
        <RangeField
          label="Top up amount"
          helpText={`${formatCentsAsUsd(AUTOTOPUP_AMOUNT_MIN_CENTS)}–${formatCentsAsUsd(AUTOTOPUP_AMOUNT_MAX_CENTS)}`}
          valueCents={amountCents}
          setValueCents={setAmountCents}
          minCents={AUTOTOPUP_AMOUNT_MIN_CENTS}
          maxCents={AUTOTOPUP_AMOUNT_MAX_CENTS}
          disabled={saving()}
          errorText={amountError}
        />
        <RangeField
          label="When credits drop below"
          helpText={`${formatCentsAsUsd(AUTOTOPUP_THRESHOLD_MIN_CENTS)}–${formatCentsAsUsd(AUTOTOPUP_THRESHOLD_MAX_CENTS)}`}
          valueCents={thresholdCents}
          setValueCents={setThresholdCents}
          minCents={AUTOTOPUP_THRESHOLD_MIN_CENTS}
          maxCents={AUTOTOPUP_THRESHOLD_MAX_CENTS}
          disabled={saving()}
          errorText={thresholdError}
        />
        <RangeField
          label="Monthly cap"
          helpText={`${formatCentsAsUsd(AUTOTOPUP_BUDGET_MIN_CENTS)}–${formatCentsAsUsd(AUTOTOPUP_BUDGET_MAX_CENTS)}`}
          valueCents={budgetCents}
          setValueCents={setBudgetCents}
          minCents={AUTOTOPUP_BUDGET_MIN_CENTS}
          maxCents={AUTOTOPUP_BUDGET_MAX_CENTS}
          disabled={saving()}
          errorText={budgetError}
        />
      </div>

      <div class="flex flex-col gap-2 rounded-md border p-3">
        <div class="flex items-center justify-between text-sm">
          <span class="text-muted-foreground">Spent this period</span>
          <span class="font-mono font-semibold">
            {formatCentsAsUsd(monthlySpentCents())} of{" "}
            {formatCentsAsUsd(budgetCents())}
          </span>
        </div>
        <div
          class="h-2 w-full rounded-full bg-muted overflow-hidden"
          role="progressbar"
          aria-valuenow={spentPercent()}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Monthly auto-topup spend"
        >
          <div
            class="h-full bg-primary transition-[width] duration-300"
            style={{ width: `${spentPercent()}%` }}
          />
        </div>
      </div>

      <div class="flex justify-end">
        <Button
          type="button"
          size="sm"
          onClick={() => persist()}
          disabled={
            saving() ||
            settingUpPayment() ||
            hasErrors() ||
            !autoTopupSupported()
          }
        >
          <Show when={saving()} fallback={<>Save auto-topup</>}>
            Saving…
          </Show>
        </Button>
      </div>

      <Show when={!hasPayAsYouGoSetup() && autoTopupSupported()}>
        <div class="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={startPaymentSetup}
            disabled={settingUpPayment() || hasErrors()}
          >
            <Show when={settingUpPayment()} fallback={<>Set up payments</>}>
              Opening…
            </Show>
          </Button>
        </div>
      </Show>
    </div>
  )
}

export default AutoTopupSettings
