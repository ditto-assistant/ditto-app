import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";
import { useWorkspace } from "@heyditto/console-core";
import {
  CompanyDittos,
  IncomingTransfers,
  PersonalDittos,
  useCompanyList,
  useNavigateTo,
} from "@heyditto/console-features";
import { PageHeader } from "@heyditto/console-ui";

type DittosSearch = { q?: string; create?: string };

export const Route = createFileRoute("/dittos")({
  component: DittosPage,
  validateSearch: (search: Record<string, unknown>): DittosSearch => ({
    q: typeof search.q === "string" && search.q ? search.q : undefined,
    create: typeof search.create === "string" && search.create ? search.create : undefined,
  }),
});

function DittosPage() {
  const workspace = useWorkspace();
  const companies = useCompanyList();
  const search = Route.useSearch();
  const navigate = useNavigateTo();
  const hrefFor = (g: { appID: string }) => `/dittos/${g.appID}`;
  return (
    <div class="page">
      <PageHeader
        kicker="03 · Knowledge"
        title="Spaces"
        description={
          workspace.activeCompany()
            ? `Knowledge spaces owned by ${workspace.activeCompany()?.name}. Members inherit access by role.`
            : "Single-purpose knowledge spaces you own, each with keys scoped to it alone. Apps you own appear with the Spaces under them."
        }
      />
      <IncomingTransfers />
      <Show
        when={workspace.activeCompany()}
        fallback={
          <PersonalDittos
            companies={companies()}
            initialQuery={search().q}
            initialCreateParent={search().create}
            hrefFor={hrefFor}
            onOpen={(g) => navigate(hrefFor(g))}
          />
        }
      >
        {(company) => (
          <CompanyDittos
            room="developer"
            company={company() as never}
            companies={companies()}
            canManage={workspace.canManage()}
            initialQuery={search().q}
            initialCreateParent={search().create}
            hrefFor={hrefFor}
            onOpen={(g) => navigate(hrefFor(g))}
          />
        )}
      </Show>
    </div>
  );
}
