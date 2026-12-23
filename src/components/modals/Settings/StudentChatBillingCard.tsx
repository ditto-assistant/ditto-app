import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  type Component,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { dollarsToCreditUnits } from "@/api/billingResources"
import {
  companyStudentChatBillingURL,
  COURSE_CREDIT_UNITS_PER_USD,
  formatCreditUnitsUSD,
  SpaceStudentChatBillingSchema,
  spaceStudentChatBillingURL,
  STUDENT_CHAT_BILLING_MODES,
  type StudentChatBillingChange,
  type StudentChatBillingMode,
  StudentChatBillingSettingsSchema,
  updateCompanyStudentChatBilling,
  updateSpaceStudentChatBilling,
} from "@/api/studentChatBilling"
import { guestShareDisplayName } from "@/components/modals/Settings/knowledgeGraphsAccess"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useGraphShares } from "@/hooks/useAppStore"
import { msg, T, useT, Var } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

const MODE_LABELS: Record<StudentChatBillingMode, ReturnType<typeof msg>> = {
  org_pays: msg("Organization pays, up to a monthly limit per student"),
  student_pays: msg("Students use their own Ditto credits"),
  org_then_student: msg(
    "Organization pays up to the limit, then students' own credits"
  ),
}

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-80"

function dollarsInput(units: number): string {
  return (units / COURSE_CREDIT_UNITS_PER_USD).toFixed(2)
}

/**
 * Space managers choose who pays for students' Course Coach chat in a
 * company-owned Space and see each student's usage this billing period.
 * Hidden on Spaces the backend does not treat as company course Spaces.
 */
export const SpaceStudentChatBillingCard: Component<{
  appId: Accessor<string>
}> = (props) => {
  const t = useT()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: () => ["spaceStudentChatBilling", props.appId()],
    url: () => spaceStudentChatBillingURL(props.appId()),
    schema: SpaceStudentChatBillingSchema,
    enabled: () => props.appId().length > 0,
    staleTime: 15 * 1000,
  })
  const shares = useGraphShares(props.appId)
  const manager = createMemo(() => {
    const data = queryData(query)
    return data && data.role === "manager" && "settings" in data
      ? data
      : undefined
  })
  const names = createMemo(() => {
    const out = new Map<string, string>()
    for (const share of queryData(shares)?.shares ?? []) {
      if (share.subjectType === "user")
        out.set(share.subjectId, guestShareDisplayName(share))
    }
    return out
  })
  const [limitDraft, setLimitDraft] = createSignal<string | null>(null)
  const update = useMutation(() => ({
    mutationFn: (change: StudentChatBillingChange) =>
      updateSpaceStudentChatBilling(props.appId(), change),
    onSuccess: () => {
      setLimitDraft(null)
      void queryClient.invalidateQueries({
        queryKey: ["spaceStudentChatBilling", props.appId()],
      })
    },
    onError: (error: unknown) =>
      notifyError(error, t, { operation: t(msg("Save student billing")) }),
  }))

  const changeMode = (value: string) => {
    if (value === "") void update.mutate({ clearMode: true })
    else void update.mutate({ mode: value as StudentChatBillingMode })
  }
  const saveLimit = () => {
    const draft = limitDraft()
    if (draft === null) return
    const units = dollarsToCreditUnits(draft, COURSE_CREDIT_UNITS_PER_USD)
    if (units === null) {
      notifyError(new Error("invalid amount"), t, {
        operation: t(msg("Save student billing")),
      })
      return
    }
    void update.mutate({ studentLimitCreditUnits: units })
  }

  return (
    <Show when={manager()}>
      {(view) => (
        <SettingsGroup
          title={<T>Student coach billing</T>}
          description={
            <T>
              Choose who pays when students chat with this Space's coach.
              Students see this before their first message. Editors and members
              keep their usual licenses.
            </T>
          }
        >
          <SettingsRow
            title={<T>Who pays</T>}
            description={
              <Show
                when={view().settings.mode}
                fallback={
                  <T>
                    Using the organization default:{" "}
                    <Var name="mode">
                      {t(MODE_LABELS[view().settings.orgMode ?? "org_pays"])}
                    </Var>
                  </T>
                }
              >
                <T>This Space overrides the organization default.</T>
              </Show>
            }
            action={
              <select
                class={SELECT_CLASS}
                value={view().settings.mode ?? ""}
                disabled={update.isPending}
                aria-label={t(msg("Who pays for student coach chat"))}
                data-testid="space-student-billing-mode"
                onChange={(e) => changeMode(e.currentTarget.value)}
              >
                <option value="">{t(msg("Organization default"))}</option>
                <For each={STUDENT_CHAT_BILLING_MODES}>
                  {(mode) => (
                    <option value={mode}>{t(MODE_LABELS[mode])}</option>
                  )}
                </For>
              </select>
            }
          />
          <Show when={view().settings.effectiveMode !== "student_pays"}>
            <SettingsRow
              title={<T>Monthly limit per student</T>}
              description={
                <T>
                  What the organization covers for each student in this Space
                  per billing period. Default{" "}
                  <Var name="amount">
                    {formatCreditUnitsUSD(
                      view().settings.defaultStudentLimitCreditUnits
                    )}
                  </Var>
                  .
                </T>
              }
              action={
                <div class="flex items-center gap-2">
                  <Input
                    class="w-28"
                    inputmode="decimal"
                    aria-label={t(msg("Monthly limit per student in dollars"))}
                    data-testid="space-student-billing-limit"
                    value={
                      limitDraft() ??
                      dollarsInput(
                        view().settings.effectiveStudentLimitCreditUnits
                      )
                    }
                    onInput={(e) => setLimitDraft(e.currentTarget.value)}
                  />
                  <Button
                    variant="outline"
                    disabled={limitDraft() === null || update.isPending}
                    onClick={saveLimit}
                  >
                    <T>Save</T>
                  </Button>
                  <Show when={view().settings.studentLimitCreditUnits != null}>
                    <Button
                      variant="ghost"
                      disabled={update.isPending}
                      onClick={() =>
                        void update.mutate({ clearStudentLimit: true })
                      }
                    >
                      <T>Use org default</T>
                    </Button>
                  </Show>
                </div>
              }
            />
          </Show>
          <Show when={view().students.length > 0}>
            <ul
              class="divide-y divide-border rounded-md border border-border text-sm"
              data-testid="space-student-billing-usage"
            >
              <For each={view().students} keyed={(s) => s.userUID}>
                {(student) => (
                  <li class="flex items-center justify-between gap-3 px-3 py-2">
                    <span class="truncate">
                      {names().get(student().userUID) ?? t(msg("Student"))}
                    </span>
                    <span class="flex items-center gap-2 text-muted-foreground">
                      <T>
                        Org paid{" "}
                        <Var name="org">
                          {formatCreditUnitsUSD(student().orgPaidCreditUnits)}
                        </Var>{" "}
                        of{" "}
                        <Var name="limit">
                          {formatCreditUnitsUSD(student().limitCreditUnits)}
                        </Var>
                      </T>
                      <Show when={student().studentPaidCreditUnits > 0}>
                        <T>
                          · student paid{" "}
                          <Var name="student">
                            {formatCreditUnitsUSD(
                              student().studentPaidCreditUnits
                            )}
                          </Var>
                        </T>
                      </Show>
                      <Show when={student().atLimit}>
                        <Badge variant="secondary">
                          <T>At limit</T>
                        </Badge>
                      </Show>
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </SettingsGroup>
      )}
    </Show>
  )
}

/** Org owners/admins set the default every course Space inherits. */
export const OrgStudentChatBillingCard: Component<{ companyId: string }> = (
  props
) => {
  const t = useT()
  const queryClient = useQueryClient()
  const query = useDittoQuery({
    queryKey: () => ["companyStudentChatBilling", props.companyId],
    url: () => companyStudentChatBillingURL(props.companyId),
    schema: StudentChatBillingSettingsSchema,
    staleTime: 15 * 1000,
  })
  const settings = () => queryData(query)
  const [limitDraft, setLimitDraft] = createSignal<string | null>(null)
  const update = useMutation(() => ({
    mutationFn: (change: StudentChatBillingChange) =>
      updateCompanyStudentChatBilling(props.companyId, change),
    onSuccess: () => {
      setLimitDraft(null)
      void queryClient.invalidateQueries({
        queryKey: ["companyStudentChatBilling", props.companyId],
      })
      void queryClient.invalidateQueries({
        queryKey: ["spaceStudentChatBilling"],
      })
    },
    onError: (error: unknown) =>
      notifyError(error, t, { operation: t(msg("Save student billing")) }),
  }))
  const saveLimit = () => {
    const draft = limitDraft()
    if (draft === null) return
    const units = dollarsToCreditUnits(draft, COURSE_CREDIT_UNITS_PER_USD)
    if (units === null) {
      notifyError(new Error("invalid amount"), t, {
        operation: t(msg("Save student billing")),
      })
      return
    }
    void update.mutate({ studentLimitCreditUnits: units })
  }
  return (
    <Show when={settings()}>
      {(s) => (
        <SettingsGroup
          title={<T>Organization default for student coach billing</T>}
          description={
            <T>
              Applies to every course Space this organization owns unless a
              Space overrides it.
            </T>
          }
        >
          <SettingsRow
            title={<T>Who pays</T>}
            action={
              <select
                class={SELECT_CLASS}
                value={s().effectiveMode}
                disabled={update.isPending}
                aria-label={t(msg("Organization default for who pays"))}
                data-testid="org-student-billing-mode"
                onChange={(e) => {
                  if (e.currentTarget.value === "")
                    void update.mutate({ clearMode: true })
                  else
                    void update.mutate({
                      mode: e.currentTarget.value as StudentChatBillingMode,
                    })
                }}
              >
                <option value="">{t(msg("Reset to default"))}</option>
                <For each={STUDENT_CHAT_BILLING_MODES}>
                  {(mode) => (
                    <option value={mode}>{t(MODE_LABELS[mode])}</option>
                  )}
                </For>
              </select>
            }
          />
          <SettingsRow
            title={<T>Monthly limit per student</T>}
            description={<T>Per student, per Space, per billing period.</T>}
            action={
              <div class="flex items-center gap-2">
                <Input
                  class="w-28"
                  inputmode="decimal"
                  aria-label={t(
                    msg("Default monthly limit per student in dollars")
                  )}
                  data-testid="org-student-billing-limit"
                  value={
                    limitDraft() ??
                    dollarsInput(s().effectiveStudentLimitCreditUnits)
                  }
                  onInput={(e) => setLimitDraft(e.currentTarget.value)}
                />
                <Button
                  variant="outline"
                  disabled={limitDraft() === null || update.isPending}
                  onClick={saveLimit}
                >
                  <T>Save</T>
                </Button>
              </div>
            }
          />
        </SettingsGroup>
      )}
    </Show>
  )
}
