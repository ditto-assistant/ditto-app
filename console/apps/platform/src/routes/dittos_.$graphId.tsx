import { createFileRoute } from "@tanstack/solid-router";
import { createMemo, Show } from "solid-js";
import { graphAPI, queryKeys } from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useWorkspace } from "@heyditto/console-core";
import {
  companyGraphSummaries,
  DittoDetail,
  personalGraphSummaries,
  useCompanyList,
  useInvalidate,
  useNavigateTo,
} from "@heyditto/console-features";
import { EmptyState, PageHeader, PageSkeleton, Pill } from "@heyditto/console-ui";

export const Route = createFileRoute("/dittos_/$graphId")({ component: DittoPage });

function DittoPage() {
  const workspace = useWorkspace();
  const companies = useCompanyList();
  const params = Route.useParams();
  const navigate = useNavigateTo();
  const invalidate = useInvalidate();
  const company = () => workspace.activeCompany();
  const companyGraphs = createQuery(() => ({
    queryKey: queryKeys.companyGraphs(company()?.id ?? ""),
    queryFn: () => graphAPI.listForCompany(company()!.id),
    enabled: Boolean(company()),
  }));
  const personalGraphs = createQuery(() => ({
    queryKey: queryKeys.graphs,
    queryFn: graphAPI.listMine,
    enabled: !company(),
  }));
  const companyRetained = createRetainedQuery({
    query: companyGraphs,
    scope: () => `${company()?.id ?? ""}:${params().graphId}`,
  });
  const personalRetained = createRetainedQuery({
    query: personalGraphs,
    scope: () => params().graphId,
  });
  const handle = createMemo(
    () => company()?.slug ?? companies().find((c) => c.kind === "personal")?.slug ?? "",
  );
  const summaries = createMemo(() =>
    company()
      ? companyGraphSummaries(companyRetained.data() ?? [])
      : personalGraphSummaries(personalRetained.data() ?? [], handle()),
  );
  const pending = () =>
    company()
      ? !companyRetained.isReady() && companyRetained.isPending()
      : !personalRetained.isReady() && personalRetained.isPending();
  const failed = () => (company() ? companyGraphs.isError : personalGraphs.isError);
  const found = () => summaries().some((g) => g.appID === params().graphId);
  const refresh = () =>
    void invalidate(
      company() ? queryKeys.companyGraphs(company()!.id) : queryKeys.graphs,
      queryKeys.entitlements,
    );
  return (
    <div class="page">
      <PageHeader
        kicker={company() ? company()!.name : "Personal"}
        title="Ditto"
        description="One knowledge space: its identity and scoped keys. People and access for an organization's Ditto are managed in Admin."
      />
      <Show when={!pending()} fallback={<PageSkeleton rows={4} />}>
        <Show
          when={found()}
          fallback={
            <EmptyState
              title={failed() ? "Could not load this Ditto" : "Ditto not found"}
              description={
                failed()
                  ? "The workspace could not be loaded. Try again."
                  : "It may have been deleted, moved to an organization, or belong to another workspace."
              }
              action={
                <Pill
                  tone="paper"
                  size="sm"
                  onClick={() => (failed() ? refresh() : navigate("/dittos"))}
                >
                  {failed() ? "Retry" : "Back to Spaces"}
                </Pill>
              }
            />
          }
        >
          <DittoDetail
            room="developer"
            appID={params().graphId}
            graphs={summaries()}
            owner={handle()}
            companies={companies()}
            companyId={company()?.id}
            companyName={company()?.name}
            canManage={
              company()
                ? workspace.canManage() ||
                  ["owner", "admin"].includes(
                    summaries().find((g) => g.appID === params().graphId)?.role ?? "",
                  )
                : true
            }
            allowPromote={!company()}
            onChanged={refresh}
            listHref="/dittos"
            hrefFor={(g) => `/dittos/${g.appID}`}
            onNavigate={navigate}
          />
        </Show>
      </Show>
    </div>
  );
}
