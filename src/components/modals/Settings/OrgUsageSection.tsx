import "./V2UsageSettings.css"
import { ArrowRightLeft, Building2, Loader2 } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { toast } from "sonner-solid"
import type { Company } from "@/api/companies"
import { usageLegLabel } from "@/api/orgInference"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ErrorState from "@/components/ui/ErrorState"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies } from "@/hooks/useCompanies"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import {
  useCompanyCredits,
  useCompanyUsage,
  useTransferCompanyCredits,
} from "@/hooks/useOrgInference"
import { msg, T, useT, Var } from "@/i18n"
import { hasErrorStatus } from "@/types/errors"
import AutoTopUpCard from "./AutoTopUpCard"
import ResourcePlanCard from "./ResourcePlanCard"
import ResourceUsageCard from "./ResourceUsageCard"
import OrgSpendControlsCard from "./OrgSpendControlsCard"

const fmt = (n: number) => n.toLocaleString()

/** One organization's credits, the caller's allowance, and usage by billing leg. */
const OrgUsageCard: Component<{ company: Company }> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const id = () => props.company.id
  const resourceBilling = useResourceBilling(id)
  const personalBilling = useResourceBilling()
  const ownerFunded = () => resourceBilling.snapshot()?.ownerFunded === true
  const legacyFunded = () =>
    resourceBilling.snapshot()?.status === "legacy" && !ownerFunded()
  const legacyReadAvailable = () =>
    legacyFunded() ||
    (resourceBilling.query.isError &&
      !resourceBilling.snapshot() &&
      !hasErrorStatus(resourceBilling.query.error, 401))
  const credits = useCompanyCredits(id, legacyReadAvailable)
  const usage = useCompanyUsage(id, "leg", legacyReadAvailable)
  const transfer = useTransferCompanyCredits()
  const [amount, setAmount] = createSignal("")
  const [retainedCredits, setRetainedCredits] =
    createSignal<typeof credits.data>()
  const [retainedUsage, setRetainedUsage] = createSignal<typeof usage.data>()
  let retainedUserID: string | undefined
  createEffect(() => {
    const nextUserID = user()?.uid
    if (retainedUserID !== nextUserID || !nextUserID) {
      retainedUserID = nextUserID
      setRetainedCredits(undefined)
      setRetainedUsage(undefined)
      setAmount("")
    }
  })
  createEffect(() => {
    if (
      hasErrorStatus(credits.error, 401) ||
      hasErrorStatus(credits.error, 403)
    ) {
      setRetainedCredits(undefined)
    } else if (credits.data !== undefined) {
      setRetainedCredits(() => credits.data)
    }
  })
  createEffect(() => {
    if (hasErrorStatus(usage.error, 401) || hasErrorStatus(usage.error, 403)) {
      setRetainedUsage(undefined)
    } else if (usage.data !== undefined) {
      setRetainedUsage(() => usage.data)
    }
  })
  const isOwner = () => props.company.role === "owner"
  const canManageFunding = () =>
    resourceBilling.query.isSuccess &&
    isOwner() &&
    (!ownerFunded() ||
      resourceBilling.snapshot()?.fundingOwnerUID === user()?.uid)
  const canManageBilling = () =>
    resourceBilling.query.isSuccess &&
    (canManageFunding() ||
      (!ownerFunded() &&
        resourceBilling.snapshot()?.billingModel === "flexible_credits" &&
        props.company.role === "admin"))
  const myAllowance = createMemo(() =>
    retainedCredits()
      ? (retainedCredits()?.allowances ?? []).find(
          (a) => a.memberUid === (user()?.uid ?? "")
        )
      : undefined
  )
  const remaining = createMemo(() => {
    const a = myAllowance()
    if (!a || a.limitTokens === null) return null
    return Math.max(a.limitTokens - a.usedTokens, 0)
  })
  const rows = createMemo(() => retainedUsage()?.rows ?? [])

  const doTransfer = async () => {
    if (!legacyFunded() || !canManageFunding()) return
    const tokens = Number(amount().replace(/[_,\s]/g, ""))
    if (!Number.isInteger(tokens) || tokens <= 0) {
      toast.error(t(msg("Enter a whole number of credits")))
      return
    }
    try {
      const res = await transfer.mutateAsync({ companyId: id(), tokens })
      toast.success(
        t(msg("Moved {{tokens}} credits to {{name}}"), {
          tokens: fmt(res.transferredTokens || tokens),
          name: props.company.name,
        })
      )
      setAmount("")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t(msg("Transfer failed"))
      )
    }
  }

  return (
    <div
      class="v2-org-usage-card min-w-0 rounded-md border bg-background/60 p-4"
      data-testid={`org-usage-${props.company.id}`}
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-2 font-medium">
          <Building2 class="h-4 w-4 text-primary" />
          <span>{props.company.name}</span>
          <span class="text-xs text-muted-foreground">
            {props.company.role}
          </span>
        </div>
        <Show when={legacyReadAvailable() && retainedCredits()}>
          <div class="text-sm">
            <T>
              Balance: <Var>{fmt(retainedCredits()?.balanceTokens ?? 0)}</Var>{" "}
              credits
            </T>
          </div>
        </Show>
      </div>
      <Show
        when={
          isOwner() &&
          !ownerFunded() &&
          !legacyFunded() &&
          !personalBilling.snapshot() &&
          !(resourceBilling.query.isError && !resourceBilling.snapshot())
        }
      >
        <Show
          when={personalBilling.query.isError}
          fallback={
            <p role="status">
              <T>Loading organization billing status</T>
            </p>
          }
        >
          <ErrorState
            title={t(msg("Couldn't load organization billing status"))}
            message={t(msg("Try again before changing billing settings."))}
            onRetry={() => void personalBilling.query.refetch()}
          />
        </Show>
      </Show>
      <Show
        when={
          !legacyFunded() &&
          (ownerFunded() ||
            (isOwner() &&
              personalBilling.snapshot()?.billingModel === "flexible_credits" &&
              ["pro", "business"].includes(
                personalBilling.snapshot()?.planKey ?? ""
              )))
        }
      >
        <div class="mt-4">
          <Show
            when={(resourceBilling.snapshot()?.creditUnitsPerUSD ?? 0) > 0}
            fallback={
              <Show when={!resourceBilling.query.isError}>
                <p role="status">
                  <T>Loading organization billing status</T>
                </p>
              </Show>
            }
          >
            <OrgSpendControlsCard
              companyId={props.company.id}
              canManage={canManageFunding()}
              creditUnitsPerUSD={
                resourceBilling.snapshot()?.creditUnitsPerUSD ?? 0
              }
              onFundingChanged={() => void resourceBilling.query.refetch()}
            />
          </Show>
        </div>
      </Show>
      <Show when={resourceBilling.query.isError && !resourceBilling.snapshot()}>
        <ErrorState
          title={t(msg("Couldn't load organization billing status"))}
          message={t(msg("Try again before changing billing settings."))}
          onRetry={() => void resourceBilling.query.refetch()}
        />
      </Show>
      <Show when={legacyReadAvailable()}>
        <Show when={credits.isPending && !retainedCredits()}>
          <p role="status" class="mt-2 text-sm text-muted-foreground">
            <T>Loading balance…</T>
          </p>
        </Show>
        <Show when={credits.isError}>
          <ErrorState
            title={t(msg("Couldn't refresh organization balance"))}
            message={
              retainedCredits()
                ? t(msg("Showing the last loaded balance."))
                : t(msg("Balance and allowance are unavailable."))
            }
            onRetry={() => void credits.refetch()}
          />
        </Show>
        <Show when={usage.isPending && !retainedUsage()}>
          <p role="status" class="mt-2 text-sm text-muted-foreground">
            <T>Loading usage…</T>
          </p>
        </Show>
        <Show when={usage.isError}>
          <ErrorState
            title={t(msg("Couldn't refresh organization usage"))}
            message={
              retainedUsage()
                ? t(msg("Showing the last loaded usage."))
                : t(msg("Usage is unavailable."))
            }
            onRetry={() => void usage.refetch()}
          />
        </Show>
        <Show when={retainedCredits()}>
          <p class="mt-1 text-xs text-muted-foreground">
            <Show
              when={myAllowance()}
              fallback={
                <Show
                  when={retainedCredits()?.canManage}
                  fallback={
                    <T>You have no allowance on this organization yet.</T>
                  }
                >
                  <T>Managers spend without an allowance.</T>
                </Show>
              }
            >
              {(a) => (
                <Show
                  when={remaining() !== null}
                  fallback={
                    <T>
                      Your allowance: unlimited (<Var>{a().period}</Var>)
                    </T>
                  }
                >
                  <T>
                    Your allowance: <Var>{fmt(remaining() ?? 0)}</Var> of{" "}
                    <Var>{fmt(a().limitTokens ?? 0)}</Var> credits left this{" "}
                    <Var>{a().period}</Var>
                  </T>
                </Show>
              )}
            </Show>
          </p>
        </Show>
        <Show when={retainedUsage() && rows().length > 0}>
          <table class="v2-org-usage-table mt-3 w-full text-left text-xs">
            <thead class="text-muted-foreground">
              <tr>
                <th class="py-1 font-medium">
                  <T>Billing</T>
                </th>
                <th class="py-1 font-medium">
                  <T>Calls</T>
                </th>
                <th class="py-1 font-medium">
                  <T>Ditto credits</T>
                </th>
                <th class="py-1 font-medium">
                  <T>List price (credits)</T>
                </th>
              </tr>
            </thead>
            <tbody>
              <For each={rows()}>
                {(row) => (
                  <tr class="border-t">
                    <td class="py-1">
                      <Show
                        when={usageLegLabel(row.bucket) === "byok"}
                        fallback={<span>{row.bucket || t(msg("Ditto"))}</span>}
                      >
                        <span>
                          <T>Your keys · not billed by Ditto</T>
                        </span>
                      </Show>
                    </td>
                    <td class="py-1" data-label={t(msg("Calls"))}>
                      {fmt(row.calls)}
                    </td>
                    <td class="py-1" data-label={t(msg("Ditto credits"))}>
                      {fmt(row.dittoTokens)}
                    </td>
                    <td
                      class="py-1"
                      data-label={t(msg("List price (credits)"))}
                    >
                      {fmt(row.listPriceTokens + row.byokListPriceTokens)}
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
        <Show when={retainedUsage() && rows().length === 0}>
          <p class="mt-2 text-xs text-muted-foreground">
            <T>No inference usage recorded for this organization yet.</T>
          </p>
        </Show>
        <Show when={legacyFunded() && isOwner()}>
          <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="text"
              inputmode="numeric"
              value={amount()}
              placeholder={t(msg("Credits to move from your balance"))}
              aria-label={t(msg("Credits to transfer to {{name}}"), {
                name: props.company.name,
              })}
              onInput={(e) => setAmount(e.currentTarget.value)}
              class="sm:max-w-xs"
            />
            <Button
              type="button"
              size="sm"
              disabled={
                !canManageFunding() ||
                transfer.isPending ||
                amount().trim() === ""
              }
              onClick={doTransfer}
            >
              <Show
                when={!transfer.isPending}
                fallback={<Loader2 class="h-4 w-4 animate-spin" />}
              >
                <ArrowRightLeft class="h-4 w-4" />
              </Show>
              <T>Transfer credits to org</T>
            </Button>
          </div>
        </Show>
        <Show
          when={
            legacyFunded() &&
            (props.company.role === "owner" || props.company.role === "admin")
          }
        >
          <div class="mt-4">
            <AutoTopUpCard companyId={props.company.id} />
          </div>
        </Show>
      </Show>
      <Show when={resourceBilling.query.isSuccess && ownerFunded()}>
        <div class="mt-4 space-y-2 text-sm">
          <p>
            <T>
              The funding owner manages auto-top-up in their personal Usage
              settings.
            </T>
          </p>
          <Show when={canManageFunding()}>
            <Button
              as="a"
              href="/settings/usage#personal-auto-top-up"
              variant="outline"
            >
              <T>Manage personal auto-top-up</T>
            </Button>
          </Show>
        </div>
      </Show>
      <div class="mt-4 space-y-4">
        <ResourceUsageCard
          companyId={props.company.id}
          canManage={canManageBilling()}
        />
        <ResourcePlanCard
          companyId={props.company.id}
          canManage={canManageBilling()}
        />
      </div>
    </div>
  )
}

/**
 * Settings → Usage → Organizations (backend#2441): rendered only when the user
 * belongs to at least one real organization, so solo accounts issue no extra
 * requests.
 */
const OrgUsageSection: Component = () => {
  const t = useT()
  const { user } = useAuth()
  const companies = useCompanies()
  const [retained, setRetained] = createStore<{ orgs: Company[] }>({ orgs: [] })
  let retainedUserID: string | undefined
  createEffect(() => {
    const nextUserID = user()?.uid
    if (retainedUserID !== nextUserID || !nextUserID) {
      retainedUserID = nextUserID
      setRetained("orgs", [])
    }
  })
  createEffect(() => {
    if (
      hasErrorStatus(companies.error, 401) ||
      hasErrorStatus(companies.error, 403)
    ) {
      setRetained("orgs", [])
      return
    }
    if (companies.data !== undefined) {
      const next = (companies.data?.companies ?? []).filter(
        (company) => company.kind !== "personal"
      )
      setRetained("orgs", reconcile(next, { key: "id" }))
    }
  })
  const orgs = createMemo(() => retained.orgs)
  return (
    <>
      <Show when={companies.isError}>
        <ErrorState
          title={t(msg("Couldn't load organizations"))}
          message={t(msg("Check your connection and try again."))}
          onRetry={() => void companies.refetch()}
        />
      </Show>
      <Show when={orgs().length > 0}>
        <section class="v2-org-usage-settings min-w-0 rounded-lg border bg-card/80 p-5 shadow-sm">
          <h3 class="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Building2 class="h-4 w-4 text-primary" />
            <T>Organizations</T>
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>
              Orgs on the flexible plan spend the owner's credits within org and
              member limits. Earlier org contracts keep their balances and
              financial history. Shared-key usage is tracked for accounting.
            </T>
          </p>
          <div class="mt-3 space-y-3">
            <For each={orgs()}>{(c) => <OrgUsageCard company={c} />}</For>
          </div>
        </section>
      </Show>
    </>
  )
}

export default OrgUsageSection
