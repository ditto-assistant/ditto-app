import { Show } from "solid-js";
import { createFileRoute } from "@tanstack/solid-router";
import { useWorkspace } from "@heyditto/console-core";
import { ApprovalHistory, ApprovalLink, ApprovalsPanel } from "@heyditto/console-features";
import { PageHeader, Section } from "@heyditto/console-ui";

export interface ApprovalsSearch {
  /** The call an agent's approval link points at. */
  id?: string;
}

export const Route = createFileRoute("/approvals")({
  validateSearch: (search: Record<string, unknown>): ApprovalsSearch => ({
    id: typeof search.id === "string" && search.id ? search.id : undefined,
  }),
  component: ApprovalsPage,
});

/**
 * Calls waiting on a person.
 *
 * Available in a personal context too, not just an organization's: a personal
 * endpoint holds calls the same way, and the Ditto app's notification pane is
 * not somewhere a fleet operator lives.
 */
function ApprovalsPage() {
  const workspace = useWorkspace();
  const company = () => workspace.activeCompany();
  const search = Route.useSearch();
  return (
    <div class="page">
      <PageHeader
        kicker="04 · Approvals"
        title="Waiting on you"
        description="A tool that can change or delete something was called through an endpoint and held. Held calls have not run — the agent was told the call was queued, and given a link back here. Everything it called, approved or not, is in the history below."
      />
      <Show when={search().id}>
        {(id) => (
          <Section number="00" title="From your agent">
            <ApprovalLink id={id()} />
          </Section>
        )}
      </Show>
      <Section number="01" title="Pending">
        <ApprovalsPanel
          companyId={company()?.id ?? ""}
          companyName={company()?.name ?? "your account"}
        />
      </Section>
      <Section
        number="02"
        title="History"
        description="Every tool your agents called through these endpoints, what it returned, and whether it ran on its own or with your approval."
      >
        <ApprovalHistory companyId={company()?.id ?? ""} />
      </Section>
    </div>
  );
}
