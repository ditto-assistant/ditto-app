import { createMutation, useQueryClient } from "@tanstack/solid-query";
import { createMemo, createSignal, Show } from "solid-js";
import {
  billingAPI,
  type OrgSpendControlChange,
  queryKeys,
  type SpendMember,
} from "@heyditto/api-client";
import { createQuery, creditsToUsd, usdToCredits } from "@heyditto/console-core";
import {
  CreditAmount,
  errorMessage,
  Field,
  Input,
  Notice,
  Pill,
  QueryView,
  Section,
  Select,
  toast,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

export function OrgSpendControlsEditor(props: {
  companyId: string;
  userID: string;
  reportMembers: SpendMember[];
}) {
  const [open, setOpen] = createSignal(false);
  const [selectedUID, selectMember] = createSignal("");
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  // SpendPage keys this editor by the funding workspace and viewer.
  const { companyId, userID } = props;
  const key = queryKeys.orgSpendControls(companyId, userID);
  const scope = () => userID + ":" + companyId;
  const controls = createQuery(() => ({
    queryKey: key,
    queryFn: () => billingAPI.orgSpendControls(companyId),
    enabled: open(),
    staleTime: 0,
    refetchOnWindowFocus: false,
  }));
  const update = createMutation(() => ({
    mutationFn: (change: OrgSpendControlChange) =>
      billingAPI.updateOrgSpendControls(companyId, change),
    onSuccess: (saved) => {
      queryClient.setQueryData(key, saved);
      void invalidate(queryKeys.billingSpend(companyId, 0));
      toast.success("Spending limit saved");
    },
    onError: (cause) => toast.error(errorMessage(cause, "Couldn't save spending limit")),
  }));
  const busy = () => update.isPending || controls.fetchStatus !== "idle" || !controls.isSuccess;
  const save = async (change: OrgSpendControlChange) => {
    await update.mutateAsync(change);
  };
  const names = createMemo(
    () => new Map(props.reportMembers.map((member) => [member.key, member.label])),
  );

  return (
    <Section id="spending-limits" title="Spending limits">
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>Manage spending limits</summary>
        <Show when={open()}>
          <QueryView query={controls} scope={scope} errorTitle="We couldn't load spending limits">
            {(data) => {
              const member = () => data().members.find((row) => row.userUID === selectedUID());
              return (
                <Show
                  when={data().ownerFunded && data().ownerUID === userID}
                  fallback={
                    <Notice title="Spending controls unavailable">
                      Only the funding owner can change limits.
                    </Notice>
                  }
                >
                  <div class="stack">
                    <p class="muted small">
                      Choose a member to see their current limit, set a custom amount, or restore
                      their default.
                    </p>
                    <Show when={controls.isRefetchError}>
                      <Notice title="We couldn't refresh spending limits">
                        <Pill onClick={() => void controls.refetch()}>Try again</Pill>
                      </Notice>
                    </Show>
                    <LimitForm
                      label="Organization"
                      inheritedLabel="Match included usage"
                      inherited={data().orgLimitAutomatic}
                      limit={data().orgLimitCreditUnits}
                      busy={busy()}
                      save={(limit) =>
                        save(
                          limit === null
                            ? { orgLimitAutomatic: true }
                            : { orgLimitCreditUnits: limit },
                        )
                      }
                    />
                    <LimitForm
                      label="Default member"
                      inheritedLabel="Equal share per licensed seat"
                      inherited={data().defaultMemberLimitAutomatic}
                      limit={data().defaultMemberLimitCreditUnits}
                      busy={busy()}
                      save={(limit) =>
                        save(
                          limit === null
                            ? { defaultMemberLimitAutomatic: true }
                            : { defaultMemberLimitCreditUnits: limit },
                        )
                      }
                    />
                    <Field label="Individual member">
                      <Select
                        value={selectedUID()}
                        placeholder="Choose a member"
                        options={data().members.map((row) => ({
                          value: row.userUID,
                          label: names().get(row.userUID) || row.userUID,
                        }))}
                        onChange={(event) => selectMember(event.currentTarget.value)}
                        disabled={busy()}
                      />
                    </Field>
                    <Show when={member()?.userUID} keyed>
                      {(userUID) => (
                        <div class="stack-sm">
                          <p class="muted small">
                            Used <CreditAmount credits={member()?.usedCreditUnits} usdOnly /> of{" "}
                            <CreditAmount credits={member()?.limitCreditUnits} usdOnly /> this month
                          </p>
                          <LimitForm
                            label="Individual member"
                            inheritedLabel={
                              member()?.inheritsOrgLimit
                                ? "Use organization limit"
                                : "Use role default"
                            }
                            inherited={!member()?.override}
                            limit={member()!.limitCreditUnits}
                            busy={busy()}
                            save={(limitCreditUnits) =>
                              save({ memberLimits: [{ userUID, limitCreditUnits }] })
                            }
                          />
                        </div>
                      )}
                    </Show>
                  </div>
                </Show>
              );
            }}
          </QueryView>
        </Show>
      </details>
    </Section>
  );
}

function LimitForm(props: {
  label: string;
  inheritedLabel: string;
  inherited: boolean;
  limit: number;
  busy: boolean;
  save: (limit: number | null) => Promise<void>;
}) {
  const [mode, setMode] = createSignal<"inherit" | "custom">();
  const [draft, setDraft] = createSignal<string>();
  const selectedMode = () => mode() ?? (props.inherited ? "inherit" : "custom");
  const amount = () => draft() ?? String(creditsToUsd(props.limit));
  const credits = () => usdToCredits(Number(amount()));
  const valid = () =>
    selectedMode() === "inherit" ||
    (amount().trim() !== "" &&
      Number.isFinite(Number(amount())) &&
      Number(amount()) >= 0 &&
      Number.isSafeInteger(credits()));
  const dirty = () =>
    selectedMode() === "inherit" ? !props.inherited : props.inherited || credits() !== props.limit;
  return (
    <form
      class="stack-sm"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid() || !dirty() || props.busy) return;
        try {
          await props.save(selectedMode() === "inherit" ? null : credits());
          setMode(undefined);
          setDraft(undefined);
        } catch {
          // The mutation reports the error and the draft stays available for retry.
        }
      }}
    >
      <Field label={props.label + " limit"}>
        <Select
          value={selectedMode()}
          options={[
            { value: "inherit", label: props.inheritedLabel },
            { value: "custom", label: "Set a custom limit" },
          ]}
          onChange={(event) =>
            setMode(event.currentTarget.value === "inherit" ? "inherit" : "custom")
          }
          disabled={props.busy}
        />
      </Field>
      <Show when={selectedMode() === "custom"}>
        <Field label={props.label + " monthly limit (USD)"} hint="A $0 limit stops new work.">
          <Input
            type="number"
            aria-label={props.label + " monthly limit (USD)"}
            inputMode="decimal"
            min="0"
            step="0.000000001"
            required
            value={amount()}
            onInput={(event) => setDraft(event.currentTarget.value)}
            disabled={props.busy}
          />
        </Field>
      </Show>
      <div class="cluster">
        <Pill type="submit" disabled={!valid() || !dirty() || props.busy}>
          Save {props.label.toLowerCase()} limit
        </Pill>
      </div>
    </form>
  );
}
