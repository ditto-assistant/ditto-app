import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { useWorkspace } from "@heyditto/console-core";
import { OrgAllowancesPanel, OrgCreditsPanel, OrgUsagePanel } from "@heyditto/console-features";
import { EmptyState, Notice, PageHeader, Section } from "@heyditto/console-ui";
import { Wallet } from "lucide-solid";

export const Route = createFileRoute("/credits")({ component: CreditsPage });

/** Organization credits, member allowances and usage. Personal spend lives in the Ditto app. */
function CreditsPage() {
  const workspace = useWorkspace();
  const company = () => workspace.activeCompany();
  const team = () => {
    const c = company();
    return c && c.kind === "company" ? c : null;
  };
  const isOwner = () => company()?.role === "owner";
  return (
    <div class="page">
      <PageHeader
        kicker="03 · Credits & usage"
        title={company() ? `${company()!.name} credits` : "Credits & usage"}
        description={
          company()
            ? "The organization pays for its own endpoints. Fund it, decide who may spend, and audit every call — including the ones on your own provider keys that Ditto does not bill."
            : "Pick an organization in the switcher to manage its credits. Your personal balance and usage live in the Ditto app under Settings → Usage."
        }
      />
      <Show
        when={team()}
        fallback={
          <EmptyState
            icon={<Wallet aria-hidden="true" />}
            title="No organization selected"
            description="Organization credits, allowances and usage appear here once you switch to a team organization."
            action={
              <a
                class="pill ghost"
                href="https://app.heyditto.ai/settings/usage"
                target="_blank"
                rel="noreferrer"
              >
                Open personal usage in the Ditto app
              </a>
            }
          />
        }
      >
        {(active) => (
          <>
            <Show when={!workspace.canManage()}>
              <Notice title="Read-only access">
                You're a {active().role || "member"} of {active().name || `@${active().slug}`}.
                Owners and admins fund the organization and set allowances; you can see the balance
                and usage here.
              </Notice>
            </Show>
            <Section
              number="01"
              title="Balance"
              description="Credits the organization's endpoints draw from."
            >
              <OrgCreditsPanel
                companyId={active().id}
                companyName={active().name || `@${active().slug}`}
                isOwner={isOwner()}
              />
            </Section>
            <Section
              number="02"
              title="Member allowances"
              description="Consumption grants per head. Members without one cannot mint keys on org endpoints."
            >
              <OrgAllowancesPanel companyId={active().id} />
            </Section>
            <Section
              number="03"
              title="Usage"
              description="Everything the organization's endpoints did, grouped how you like. Legs served on your own keys are audited but not billed by Ditto."
            >
              <OrgUsagePanel companyId={active().id} />
            </Section>
          </>
        )}
      </Show>
    </div>
  );
}
