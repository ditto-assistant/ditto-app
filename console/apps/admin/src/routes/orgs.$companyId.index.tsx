import {
  createQuery,
  createRetainedQuery,
  siblingConsoleURL,
  useAuth,
} from "@heyditto/console-core";
import { createMutation } from "@tanstack/solid-query";
import { createFileRoute } from "@tanstack/solid-router";
import { Sparkles } from "lucide-solid";
import { Show } from "solid-js";
import { companyAPI, queryKeys } from "@heyditto/api-client";
import {
  creditsTitle,
  formatCreditsCompact,
  formatCreditsUsd,
  formatNumber,
} from "@heyditto/console-core";
import { useCompanyCredits, useInvalidate } from "@heyditto/console-features";
import {
  errorMessage,
  LoadingRows,
  Notice,
  Pill,
  Section,
  Stat,
  StatGrid,
  toast,
} from "@heyditto/console-ui";
import { useOrg } from "./orgs.$companyId";

export const Route = createFileRoute("/orgs/$companyId/")({ component: OrgOverview });

function OrgOverview() {
  const org = useOrg();
  const auth = useAuth();
  const invalidate = useInvalidate();
  const lifecycle = createQuery(() => ({
    queryKey: queryKeys.companyLifecycle(org.companyId()),
    queryFn: () => companyAPI.lifecycle(org.companyId()),
    enabled: org.canManage(),
  }));
  const credits = useCompanyCredits(() => (org.isTeam() ? org.companyId() : ""));
  const scope = () => `${auth.user()?.userID ?? ""}:${org.companyId()}`;
  const retainedLifecycle = createRetainedQuery({ query: lifecycle, scope });
  const retainedCredits = createRetainedQuery({ query: credits, scope });
  const lifecycleData = retainedLifecycle.data;
  const creditsData = retainedCredits.data;
  const allowances = () => (creditsData()?.allowances ?? []).filter((a) => a.enabled).length;
  const promote = createMutation(() => ({
    mutationFn: () => companyAPI.promoteToTeam(org.companyId()),
    onSuccess: () => {
      toast.success("This is now a team organization — invite away");
      void invalidate(queryKeys.companies, queryKeys.entitlements);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const base = () => `/orgs/${org.companyId()}`;
  return (
    <>
      <Show when={!org.isTeam() && org.canManage()}>
        <Notice
          tone="coral"
          icon={<Sparkles aria-hidden="true" />}
          title="This is your personal organization"
          actions={
            <Pill size="sm" tone="dark" busy={promote.isPending} onClick={() => promote.mutate()}>
              Upgrade to a team
            </Pill>
          }
        >
          It holds your developer apps and keys with narrow limits. Upgrade it in place to invite
          people, allow email domains and share Spaces by role. Nothing moves.
        </Notice>
      </Show>
      <Show when={org.canManage()}>
        <Section
          title="At a glance"
          description="The essentials for this organization. Select a metric to manage it."
        >
          <Show when={retainedLifecycle.isReady()} fallback={<LoadingRows rows={1} />}>
            <StatGrid>
              <Stat
                label="Members"
                value={formatNumber(lifecycleData()?.members)}
                href={`${base()}/people`}
                sub="People with access"
              />
              <Stat
                label="Spaces"
                value={formatNumber(lifecycleData()?.graphs)}
                href={`${base()}/dittos`}
                sub="Shared knowledge spaces"
              />
              <Stat
                label="Apps"
                value={formatNumber(lifecycleData()?.apps)}
                href={siblingConsoleURL("developer", `/apps?company=${org.companyId()}`)}
                sub="Developer applications"
              />
              <Show when={org.isTeam() && retainedCredits.isReady()}>
                <Show
                  when={creditsData()?.ownerWalletOnly}
                  fallback={
                    <Stat
                      label="Balance"
                      value={
                        <span title={creditsTitle(creditsData()?.balanceTokens ?? 0)}>
                          {formatCreditsUsd(creditsData()?.balanceTokens ?? 0)}
                        </span>
                      }
                      href={`${base()}/billing`}
                      sub={
                        <span title={creditsTitle(creditsData()?.balanceTokens ?? 0)}>
                          {formatCreditsCompact(creditsData()?.balanceTokens ?? 0)} · {allowances()}{" "}
                          allowance{allowances() === 1 ? "" : "s"}
                        </span>
                      }
                    />
                  }
                >
                  <Stat
                    label="Funding"
                    value="Owner’s Pro wallet"
                    href={`${base()}/billing`}
                    sub="Managed in personal billing"
                  />
                </Show>
              </Show>
            </StatGrid>
          </Show>
        </Section>
      </Show>
    </>
  );
}
