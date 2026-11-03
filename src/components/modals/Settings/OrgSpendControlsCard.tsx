import { deepData, queryData } from "@/lib/queryData"
import { useMutation } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import {
  type OrgSpendControlChange,
  type OrgSpendControls,
  OrgSpendControlsSchema,
  orgSpendControlsURL,
  updateOrgSpendControls,
} from "@/api/orgSpendControls"
import { hasErrorStatus } from "@/types/errors"
import { dollarsToCreditUnits } from "@/api/billingResources"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { useCompanyMembers } from "@/hooks/useCompanies"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** Caps authorize shared-wallet spending; they never reserve separate balances. */
const OrgSpendControlsCard: Component<{
  companyId: string
  canManage: boolean
  creditUnitsPerUSD: number
  onFundingChanged?: () => void
}> = (props) => {
  const t = useT()
  const rateReady = () =>
    Number.isSafeInteger(props.creditUnitsPerUSD) && props.creditUnitsPerUSD > 0
  const dollars = (units: number | undefined) =>
    units !== undefined && rateReady()
      ? `$${(units / props.creditUnitsPerUSD).toFixed(2)}`
      : "—"
  const fundingBlocker = () => {
    switch (snapshot()?.fundingBlockedReason) {
      case "existing_plan":
        return t(
          msg(
            "Your org has an existing plan. Review that plan before switching funding; its credits and billing history will stay with the org."
          )
        )
      case "pending_refill":
        return t(
          msg(
            "An org refill is still processing. Wait for it to finish, then try again."
          )
        )
      case "reserved_work":
        return t(
          msg(
            "Org work is still finishing. Wait for its reserved credits to be released, then try again."
          )
        )
      case "payment_hold":
      case "debt":
        if (snapshot()?.ownerFunded) {
          return t(
            msg(
              "Contact support to resolve the org's outstanding payment before continuing org work."
            )
          )
        }
        return t(
          msg(
            "Resolve the org's outstanding payment before switching funding. Your credit history will be preserved."
          )
        )
      default:
        return snapshot()?.fundingBlockedReason
          ? t(msg("This org's funding needs attention. Contact support."))
          : ""
    }
  }
  // Use integer division so prefills never contain exponent notation or round
  // an authorization up. A repeating quotient has a canonical bounded display;
  // parseUnits preserves its original units when that display is unchanged.
  const limitInput = (units: number) => {
    if (!rateReady() || !Number.isSafeInteger(units) || units < 0) return ""
    const rate = BigInt(props.creditUnitsPerUSD)
    const amount = BigInt(units)
    const whole = amount / rate
    let remainder = amount % rate
    let fraction = ""
    for (let digit = 0; remainder > 0n && digit < 18; digit++) {
      remainder *= 10n
      fraction += String(remainder / rate)
      remainder %= rate
    }
    fraction = fraction.replace(/0+$/, "")
    return fraction ? `${whole}.${fraction}` : String(whole)
  }
  const parseUnits = (value: string, original?: number) => {
    if (!rateReady()) return null
    if (
      original !== undefined &&
      Number.isSafeInteger(original) &&
      original >= 0 &&
      value === limitInput(original)
    )
      return original
    return dollarsToCreditUnits(value, props.creditUnitsPerUSD)
  }
  const errorID = (field: string) =>
    `org-spend-${props.companyId}-${field}-error`
  const orgLimitInvalid = () =>
    orgDirty() &&
    !orgAutomatic() &&
    parseUnits(orgLimit(), snapshot()?.orgLimitCreditUnits) === null
  const defaultLimitInvalid = () =>
    defaultDirty() &&
    !defaultAutomatic() &&
    parseUnits(defaultLimit(), snapshot()?.defaultMemberLimitCreditUnits) ===
      null
  const memberLimitInvalid = (member: {
    userUID: string
    limitCreditUnits?: number
  }) =>
    editedMembers().includes(member.userUID) &&
    !resetMembers().includes(member.userUID) &&
    parseUnits(
      memberLimits()[member.userUID] ?? "",
      member.limitCreditUnits
    ) === null
  const { user } = useAuth()
  const membersQuery = useCompanyMembers(() => props.companyId)
  const [memberNames, setMemberNames] = createSignal<Record<string, string>>({})
  createEffect(
    () => ({
      data: deepData(queryData(membersQuery)),
      error: membersQuery.isError,
      fallback: t(msg("Member")),
    }),
    ({ data, error, fallback }) => {
      if (data)
        setMemberNames(
          Object.fromEntries(
            data.members.map((member) => [
              member.userUid,
              member.name || member.email || fallback,
            ])
          )
        )
      else if (error) setMemberNames({})
    }
  )
  const query = useDittoQuery({
    queryKey: () => ["orgSpendControls", props.companyId],
    url: () => orgSpendControlsURL(props.companyId),
    schema: OrgSpendControlsSchema,
    retry: false,
    staleTime: 15_000,
  })
  const [snapshot, setSnapshot] = createSignal<OrgSpendControls>()
  const [orgLimit, setOrgLimit] = createSignal("")
  const [defaultLimit, setDefaultLimit] = createSignal("")
  const [orgAutomatic, setOrgAutomatic] = createSignal(false)
  const [defaultAutomatic, setDefaultAutomatic] = createSignal(false)
  const [orgDirty, setOrgDirty] = createSignal(false)
  const [defaultDirty, setDefaultDirty] = createSignal(false)
  const [memberLimits, setMemberLimits] = createSignal<Record<string, string>>(
    {}
  )
  const [editedMembers, setEditedMembers] = createSignal<string[]>([])
  const [resetMembers, setResetMembers] = createSignal<string[]>([])
  const [dirty, setDirty] = createSignal(false)
  const [fundingConsent, setFundingConsent] = createSignal(false)
  const [pending, setPending] = createSignal(false)
  let operation = 0
  let disposed = false
  onCleanup(() => {
    disposed = true
    operation++
  })
  const applyDraft = (data: OrgSpendControls) => {
    setOrgLimit(limitInput(data.orgLimitCreditUnits))
    setOrgAutomatic(data.orgLimitAutomatic ?? false)
    setDefaultAutomatic(data.defaultMemberLimitAutomatic ?? false)
    setDefaultLimit(limitInput(data.defaultMemberLimitCreditUnits))
    setMemberLimits(
      Object.fromEntries(
        data.members.map((member) => [
          member.userUID,
          limitInput(member.limitCreditUnits),
        ])
      )
    )
    setEditedMembers([])
    setResetMembers([])
    setOrgDirty(false)
    setDefaultDirty(false)
  }
  const resetDraft = () => {
    setSnapshot(undefined)
    setOrgLimit("")
    setDefaultLimit("")
    setMemberLimits({})
    setEditedMembers([])
    setResetMembers([])
    setOrgDirty(false)
    setDefaultDirty(false)
    setDirty(false)
    setFundingConsent(false)
  }
  let identity = ""
  let authorityIdentity = ""
  let lastCanManage = false
  let revokedSaveOperation: number | undefined
  let fundingOwnerUID = ""
  createEffect(
    () => ({
      data: deepData(queryData(query)),
      success: query.isSuccess,
      error: query.isError,
      cause: query.error,
      uid: user()?.uid,
      companyId: props.companyId,
      rate: props.creditUnitsPerUSD,
      canManage: props.canManage,
      ready: rateReady(),
    }),
    ({
      data,
      success,
      error,
      cause,
      uid,
      companyId,
      rate,
      canManage,
      ready,
    }) => {
      // Cached data remains available on a failed refetch. Only an observed new
      // funding owner invalidates the old owner's draft and consent.
      const ownerUID =
        success || error ? (data?.ownerUID ?? fundingOwnerUID) : fundingOwnerUID
      const nextAuthority = JSON.stringify([
        uid ?? "",
        companyId,
        rate,
        ownerUID,
      ])
      const next = `${nextAuthority}:${canManage}`
      const identityChanged = next !== identity
      if (identityChanged) {
        // Preserve notification eligibility only for the current operation whose
        // sole invalidation was lost permission. Actor, org, owner or rate changes
        // and a later permission restoration must fence the old result entirely.
        revokedSaveOperation =
          nextAuthority === authorityIdentity && lastCanManage && !canManage
            ? operation
            : undefined
        authorityIdentity = nextAuthority
        lastCanManage = canManage
        identity = next
        fundingOwnerUID = ownerUID
        operation++
        setPending(false)
        resetDraft()
      }
      if (success && data && ready) {
        setSnapshot(data)
        if (identityChanged || !untrack(dirty)) {
          applyDraft(data)
        }
      }
      // A failed refresh keeps the cached snapshot and draft visible (saving stays
      // disabled while the query is in error); lost access clears it.
      if (
        !ready ||
        (error &&
          (data === undefined ||
            hasErrorStatus(cause, 401) ||
            hasErrorStatus(cause, 403)))
      )
        setSnapshot(undefined)
    }
  )
  const change = (): OrgSpendControlChange | undefined => {
    if (!rateReady()) return undefined
    const org = parseUnits(orgLimit(), snapshot()?.orgLimitCreditUnits),
      member = parseUnits(
        defaultLimit(),
        snapshot()?.defaultMemberLimitCreditUnits
      )
    if (
      (orgDirty() && !orgAutomatic() && org === null) ||
      (defaultDirty() && !defaultAutomatic() && member === null)
    )
      return undefined
    const currentEditedMembers = editedMembers().filter((uid) =>
      snapshot()?.members.some((member) => member.userUID === uid)
    )
    let invalidMemberLimit = false
    const limits = currentEditedMembers.flatMap<{
      userUID: string
      limitCreditUnits: number | null
    }>((userUID) => {
      if (resetMembers().includes(userUID))
        return [{ userUID, limitCreditUnits: null }]
      const member = snapshot()?.members.find(
        (member) => member.userUID === userUID
      )
      const limitCreditUnits = parseUnits(
        memberLimits()[userUID] ?? "",
        member?.limitCreditUnits
      )
      if (limitCreditUnits === null) {
        invalidMemberLimit = true
        return []
      }
      if (
        member &&
        !member.override &&
        limitCreditUnits === member.limitCreditUnits
      )
        return []
      return [{ userUID, limitCreditUnits }]
    })
    if (invalidMemberLimit) return undefined
    return {
      ...(orgDirty()
        ? orgAutomatic()
          ? { orgLimitAutomatic: true }
          : { orgLimitCreditUnits: org! }
        : {}),
      ...(defaultDirty()
        ? defaultAutomatic()
          ? { defaultMemberLimitAutomatic: true }
          : { defaultMemberLimitCreditUnits: member! }
        : {}),
      memberLimits: limits,
    }
  }
  const mutation = useMutation(() => ({
    mutationFn: (input: {
      companyId: string
      settings: OrgSpendControlChange
    }) => updateOrgSpendControls(input.companyId, input.settings),
  }))
  const save = async () => {
    const settings = change()
    if (
      !settings ||
      !dirty() ||
      !props.canManage ||
      !snapshot() ||
      query.isError ||
      pending()
    )
      return
    const currentOperation = ++operation
    const ownerUID = snapshot()!.ownerUID
    const isCurrent = () =>
      !disposed && currentOperation === operation && props.canManage
    setPending(true)
    let saved = false
    try {
      await mutation.mutate({ companyId: props.companyId, settings })
      saved = true
      if (!isCurrent()) return
      // A successful PATCH is not proof that this form has refreshed. Keep the
      // draft and controls locked until the authoritative scoped read succeeds.
      const refreshed = await query.refetch()
      if (!isCurrent()) return
      if (!refreshed.isSuccess || !refreshed.data)
        throw refreshed.error ?? new Error("Org spending limits refresh failed")
      if (refreshed.data.ownerUID !== ownerUID) {
        // Even if the observer has not published this result yet, never leave
        // a previous owner's draft available for another authorization.
        operation++
        setPending(false)
        resetDraft()
        return
      }
      setSnapshot(refreshed.data)
      setDirty(false)
      applyDraft(refreshed.data)
    } catch (error) {
      if (
        isCurrent() ||
        (!disposed &&
          !props.canManage &&
          revokedSaveOperation === currentOperation)
      )
        notifyError(error, t, {
          operation: saved
            ? t(msg("Saved, but couldn't refresh org spending limits"))
            : t(msg("Unable to save org spending limits")),
          where: "Settings › Org usage",
        })
    } finally {
      if (isCurrent()) setPending(false)
    }
  }
  const fundOrg = async () => {
    if (
      !props.canManage ||
      !fundingConsent() ||
      !!fundingBlocker() ||
      !snapshot() ||
      snapshot()?.ownerFunded ||
      query.isError ||
      pending()
    )
      return
    const currentOperation = ++operation
    setPending(true)
    let fundingCommitted = false
    try {
      await mutation.mutate({
        companyId: props.companyId,
        settings: {
          orgLimitAutomatic: true,
          defaultMemberLimitAutomatic: true,
          memberLimits: [],
        },
      })
      fundingCommitted = true
      if (disposed || currentOperation !== operation || !props.canManage) return
      setFundingConsent(false)
      const refreshed = await query.refetch()
      if (disposed || currentOperation !== operation || !props.canManage) return
      if (!refreshed.isSuccess || !refreshed.data)
        throw refreshed.error ?? new Error("Org funding refresh failed")
      if (!refreshed.data.ownerFunded)
        throw new Error("Org funding refresh did not confirm funding")
      props.onFundingChanged?.()
    } catch (error) {
      if (
        (!disposed && currentOperation === operation && props.canManage) ||
        (!disposed &&
          !props.canManage &&
          revokedSaveOperation === currentOperation)
      )
        notifyError(error, t, {
          operation: fundingCommitted
            ? t(msg("Unable to verify org funding"))
            : t(msg("Unable to fund the org from your plan")),
          where: "Settings › Org usage",
        })
    } finally {
      if (!disposed && currentOperation === operation) setPending(false)
    }
  }
  return (
    <SettingsGroup
      title={<T>Org spending limits</T>}
      description={
        <T>
          Org work uses the owner's Pro plan and keeps existing org credits.
          Spending limits include completed and reserved work.
        </T>
      }
    >
      <div class="space-y-4 p-4">
        <Show when={query.isError}>
          <p role="alert">
            <T>
              Spending limits could not be verified. Changes remain disabled.
            </T>
          </p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            <T>Try again</T>
          </Button>
        </Show>
        <Show when={snapshot()}>
          {(current) => (
            <>
              <Show when={!current().ownerFunded}>
                <p class="text-sm">
                  <T>
                    Use your Pro plan to fund this org. Existing credits stay
                    with the org, along with their purchase and refund history.
                  </T>
                </p>
                <Show when={props.canManage}>
                  <p class="text-sm">
                    <T>
                      Org credits to keep:{" "}
                      <Var>{dollars(current().orgCreditUnits)}</Var>.
                    </T>
                  </p>
                  <Show when={fundingBlocker()}>
                    <p role="status" class="text-sm">
                      {fundingBlocker()}
                    </p>
                  </Show>
                  <label class="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={fundingConsent()}
                      disabled={pending() || !!fundingBlocker()}
                      onChange={(event) =>
                        setFundingConsent(event.currentTarget.checked)
                      }
                    />
                    <T>
                      I authorize this org to use my Pro plan and shared paid
                      credits within its spending limits. Org auto-refills will
                      stop; my personal refill settings will not change.
                    </T>
                  </label>
                  <Button
                    disabled={
                      !fundingConsent() ||
                      !!fundingBlocker() ||
                      query.isError ||
                      pending()
                    }
                    onClick={() => void fundOrg()}
                  >
                    <T>Use my Pro plan for this org</T>
                  </Button>
                </Show>
              </Show>
              <Show when={current().ownerFunded}>
                <Show when={fundingBlocker()}>
                  <p role="status" class="text-sm">
                    {fundingBlocker()}
                  </p>
                </Show>
                <p class="text-sm">
                  <T>
                    Org credit balance:{" "}
                    <Var>{dollars(current().orgCreditUnits)}</Var>. Pro credits
                    are used first, then org credits, then shared paid credits.
                  </T>
                </p>
                <p class="text-sm">
                  <T>
                    Org usage: <Var>{dollars(current().usedCreditUnits)}</Var>.
                    Reserved:{" "}
                    <Var>{dollars(current().reservedCreditUnits)}</Var>.
                    Remaining under the cap:{" "}
                    <Var>{dollars(current().remainingCreditUnits)}</Var>.
                  </T>
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Limits reset{" "}
                    <Var>{new Date(current().periodEnd).toLocaleString()}</Var>.
                    Org billing never grants access to the owner's personal
                    Space. Raising a limit authorizes spending only when the
                    shared wallet has funding.
                  </T>
                </p>
                <form
                  class="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void save()
                  }}
                >
                  <label class="block text-sm">
                    <T>Monthly org spending limit (USD)</T>
                    <Input
                      inputmode="decimal"
                      aria-invalid={orgLimitInvalid() ? "true" : "false"}
                      aria-describedby={
                        orgLimitInvalid() ? errorID("org") : undefined
                      }
                      value={orgLimit()}
                      disabled={!props.canManage || pending()}
                      onInput={(event) => {
                        setOrgLimit(event.currentTarget.value)
                        setOrgAutomatic(false)
                        setOrgDirty(true)
                        setDirty(true)
                      }}
                    />
                  </label>
                  <Show when={orgLimitInvalid()}>
                    <p
                      id={errorID("org")}
                      role="alert"
                      class="text-xs text-destructive"
                    >
                      <T>
                        Enter a valid org limit at this account's credit
                        precision.
                      </T>
                    </p>
                  </Show>
                  <Show when={props.canManage}>
                    <label class="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={orgAutomatic()}
                        disabled={pending()}
                        onChange={(event) => {
                          setOrgAutomatic(event.currentTarget.checked)
                          setOrgDirty(true)
                          setDirty(true)
                        }}
                      />
                      <T>Keep the org cap equal to the included allowance</T>
                    </label>
                  </Show>
                  <label class="block text-sm">
                    <T>Default monthly member limit (USD)</T>
                    <Input
                      inputmode="decimal"
                      aria-invalid={defaultLimitInvalid() ? "true" : "false"}
                      aria-describedby={
                        defaultLimitInvalid() ? errorID("default") : undefined
                      }
                      value={defaultLimit()}
                      disabled={!props.canManage || pending()}
                      onInput={(event) => {
                        setDefaultLimit(event.currentTarget.value)
                        setDefaultAutomatic(false)
                        setDefaultDirty(true)
                        setDirty(true)
                      }}
                    />
                  </label>
                  <Show when={defaultLimitInvalid()}>
                    <p
                      id={errorID("default")}
                      role="alert"
                      class="text-xs text-destructive"
                    >
                      <T>
                        Enter a valid default member limit at this account's
                        credit precision.
                      </T>
                    </p>
                  </Show>
                  <Show when={props.canManage}>
                    <label class="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={defaultAutomatic()}
                        disabled={pending()}
                        onChange={(event) => {
                          setDefaultAutomatic(event.currentTarget.checked)
                          setDefaultDirty(true)
                          setDirty(true)
                        }}
                      />
                      <T>
                        Keep default member limits at an equal share of the
                        included allowance
                      </T>
                    </label>
                  </Show>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Default limits give members a share of the org allowance.
                      The owner can adjust individual limits; unused headroom
                      remains in the shared pool.
                    </T>
                  </p>
                  <For each={current().members}>
                    {(member) => (
                      <div class="space-y-1 border-t pt-3">
                        <label class="block text-sm">
                          <T>
                            Monthly limit for{" "}
                            <Var>
                              {memberNames()[member.userUID] ??
                                (member.userUID === user()?.uid
                                  ? t(msg("You"))
                                  : t(msg("Member")))}
                            </Var>{" "}
                            (USD)
                          </T>
                          <Input
                            inputmode="decimal"
                            aria-invalid={
                              memberLimitInvalid(member) ? "true" : "false"
                            }
                            aria-describedby={
                              memberLimitInvalid(member)
                                ? errorID(`member-${member.userUID}`)
                                : undefined
                            }
                            value={
                              resetMembers().includes(member.userUID)
                                ? defaultLimit()
                                : (memberLimits()[member.userUID] ?? "")
                            }
                            disabled={!props.canManage || pending()}
                            onInput={(event) => {
                              setMemberLimits((previous) => ({
                                ...previous,
                                [member.userUID]: event.currentTarget.value,
                              }))
                              setEditedMembers((previous) => [
                                ...new Set([...previous, member.userUID]),
                              ])
                              setResetMembers((previous) =>
                                previous.filter((uid) => uid !== member.userUID)
                              )
                              setDirty(true)
                            }}
                          />
                        </label>
                        <Show when={memberLimitInvalid(member)}>
                          <p
                            id={errorID(`member-${member.userUID}`)}
                            role="alert"
                            class="text-xs text-destructive"
                          >
                            <T>
                              Enter a valid member limit at this account's
                              credit precision.
                            </T>
                          </p>
                        </Show>
                        <Show
                          when={
                            props.canManage &&
                            (member.override ||
                              editedMembers().includes(member.userUID))
                          }
                        >
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={pending()}
                            onClick={() => {
                              setEditedMembers((previous) => [
                                ...new Set([...previous, member.userUID]),
                              ])
                              setResetMembers((previous) => [
                                ...new Set([...previous, member.userUID]),
                              ])
                              setMemberLimits((previous) => ({
                                ...previous,
                                [member.userUID]: defaultLimit(),
                              }))
                              setDirty(true)
                            }}
                          >
                            <T>Use default member limit</T>
                          </Button>
                        </Show>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Used: <Var>{dollars(member.usedCreditUnits)}</Var>.
                            Reserved:{" "}
                            <Var>{dollars(member.reservedCreditUnits)}</Var>.
                            Remaining:{" "}
                            <Var>{dollars(member.remainingCreditUnits)}</Var>.
                          </T>
                        </p>
                      </div>
                    )}
                  </For>
                  <Show when={props.canManage}>
                    <Button
                      type="submit"
                      disabled={
                        !dirty() || !change() || query.isError || pending()
                      }
                    >
                      <T>Save org spending limits</T>
                    </Button>
                  </Show>
                </form>
              </Show>
            </>
          )}
        </Show>
      </div>
    </SettingsGroup>
  )
}
export default OrgSpendControlsCard
