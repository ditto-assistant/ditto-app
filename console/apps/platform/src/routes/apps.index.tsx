import { createFileRoute } from "@tanstack/solid-router";
import { useWorkspace } from "@heyditto/console-core";
import { AppsList, useNavigateTo } from "@heyditto/console-features";
import { PageHeader } from "@heyditto/console-ui";

export const Route = createFileRoute("/apps/")({ component: AppsPage });

function AppsPage() {
  const workspace = useWorkspace();
  const navigate = useNavigateTo();
  return (
    <div class="page">
      <PageHeader
        kicker="02 · Distribution"
        title="Your apps"
        description="An app is a Ditto with a distribution surface: admin API keys, Sign in with Ditto, tester links and a public listing. Apps belong to an organization; your personal org counts."
      />
      <AppsList
        companyId={workspace.companyId()}
        company={workspace.activeCompany() as never}
        canManage={workspace.canManage()}
        onOpen={(app) => navigate(`/apps/${app.appID}`)}
      />
    </div>
  );
}
