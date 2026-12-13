import { siblingConsoleURL } from "@heyditto/console-core";
import { createFileRoute } from "@tanstack/solid-router";
import { Sparkles } from "lucide-solid";
import { Show } from "solid-js";
import {
  OrgAllowancesPanel,
  OrgCreditsPanel,
  OrgProviderKeysPanel,
  OrgUsagePanel,
} from "@heyditto/console-features";
import { Notice, Section } from "@heyditto/console-ui";
import { useOrg } from "./orgs.$companyId";

export const Route = createFileRoute("/orgs/$companyId/billing")({ component: BillingPage });

/** The Developer console, where org endpoints are configured; localhost dev serves it on 3200. */

/**
 * Organization billing: balance and top-ups, member allowances, usage and the provider-key vault.
 * Managers edit, members read; owners can also move credits over from their personal balance.
 */
function BillingPage() {
  const org = useOrg();
  const name = () => {
    const c = org.company();
    return c ? c.name || `@${c.slug}` : "";
  };
  return (
    <Show when={org.company()}>
      {(company) => (
        <>
          <Show when={!org.isTeam()}>
            <Notice
              tone="coral"
              icon={<Sparkles aria-hidden="true" />}
              title="Personal organizations bill through your own account"
            >
              Your personal balance and usage live in the Ditto app under Settings → Usage. Upgrade
              this organization to a team to fund a shared balance and grant allowances.
            </Notice>
          </Show>
          <Show when={!org.canManage()}>
            <Notice title="Read-only">
              You can see the organization's balance and usage. Owners and admins manage credits,
              allowances and provider keys.
            </Notice>
          </Show>
          <Section
            number="01"
            title="Balance"
            description="Credits the organization's endpoints draw from. Fund it by card, or move credits over from your personal balance."
          >
            <OrgCreditsPanel
              companyId={company().id}
              companyName={name()}
              isOwner={org.isOwner()}
              canManage={org.canManage()}
              returnPath={`/orgs/${company().id}/billing`}
            />
          </Section>
          <Section
            number="02"
            title="Member allowances"
            description="Consumption grants per head. Members without one cannot mint keys on org endpoints or spend the organization's credits."
          >
            <OrgAllowancesPanel companyId={company().id} canManage={org.canManage()} />
          </Section>
          <Section
            number="03"
            title="Usage"
            description="Everything the organization's endpoints did, grouped how you like. Legs served on the organization's own provider keys are audited but not billed by Ditto."
          >
            <OrgUsagePanel companyId={company().id} />
          </Section>
          <Section
            number="04"
            title="Provider keys"
            description="The organization's vault. Org-owned endpoints route through these keys; members only ever see the provider and the last four characters."
            actions={
              <a
                class="text-link tiny"
                href={siblingConsoleURL("developer", `/endpoints?company=${company().id}`)}
                target="_blank"
                rel="noreferrer"
              >
                Endpoints in the Developer console ↗
              </a>
            }
          >
            <OrgProviderKeysPanel
              companyId={company().id}
              companyName={name()}
              canManage={org.canManage()}
            />
          </Section>
        </>
      )}
    </Show>
  );
}
