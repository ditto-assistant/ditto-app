import { createFileRoute } from "@tanstack/solid-router";
import { useWorkspace } from "@heyditto/console-core";
import { EndpointsList, useCompanyList, useNavigateTo } from "@heyditto/console-features";
import { PageHeader } from "@heyditto/console-ui";

export const Route = createFileRoute("/endpoints/")({ component: EndpointsPage });

function EndpointsPage() {
  const workspace = useWorkspace();
  const navigate = useNavigateTo();
  const companies = useCompanyList();
  return (
    <div class="page">
      <PageHeader
        kicker="01 · Ditto Router"
        title={workspace.companyId() ? "Your endpoints" : "Accessible endpoints"}
        description="Each endpoint is one URL with its own model, memory bank, tools, spend limit and keys. The slug is the model name clients send."
      />
      <EndpointsList
        companyId={workspace.companyId()}
        contextLabel={workspace.activeCompany()?.name ?? "personal"}
        companies={companies()}
        canCreate={workspace.canManage()}
        onOpen={(endpoint) => {
          workspace.select(
            endpoint.companyId
              ? { kind: "company", companyId: endpoint.companyId }
              : { kind: "personal" },
          );
          navigate(
            `/endpoints/${endpoint.id}?company=${encodeURIComponent(endpoint.companyId || "personal")}`,
          );
        }}
      />
    </div>
  );
}
