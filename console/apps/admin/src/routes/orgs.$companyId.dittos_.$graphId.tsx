import { createFileRoute } from "@tanstack/solid-router";
import { createMemo, Show } from "solid-js";
import { graphAPI, queryKeys } from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useAuth } from "@heyditto/console-core";
import {
  companyGraphSummaries,
  DittoDetail,
  useInvalidate,
  useNavigateTo,
} from "@heyditto/console-features";
import { EmptyState, PageSkeleton, Pill } from "@heyditto/console-ui";
import { useOrg } from "./orgs.$companyId";

export const Route = createFileRoute("/orgs/$companyId/dittos_/$graphId")({
  component: DittoPage,
});

function DittoPage() {
  const org = useOrg();
  const auth = useAuth();
  const params = Route.useParams();
  const navigate = useNavigateTo();
  const invalidate = useInvalidate();
  const companyId = () => params().companyId;
  const graphs = createQuery(() => ({
    queryKey: queryKeys.companyGraphs(companyId()),
    queryFn: () => graphAPI.listForCompany(companyId()),
  }));
  const retainedGraphs = createRetainedQuery({
    query: graphs,
    scope: () => `${auth.user()?.userID ?? ""}:${companyId()}`,
  });
  const summaries = createMemo(() => companyGraphSummaries(retainedGraphs.data() ?? []));
  const listHref = () => `/orgs/${companyId()}/dittos`;
  const found = () => summaries().some((g) => g.appID === params().graphId);
  return (
    <Show when={org.company()}>
      {(company) => (
        <Show when={retainedGraphs.isReady()} fallback={<PageSkeleton rows={4} />}>
          <Show
            when={found()}
            fallback={
              <EmptyState
                title="Space not found"
                description="It may have been deleted or moved to another organization."
                action={
                  <Pill tone="paper" size="sm" onClick={() => navigate(listHref())}>
                    Back to Spaces
                  </Pill>
                }
              />
            }
          >
            <DittoDetail
              room="admin"
              appID={params().graphId}
              graphs={summaries()}
              owner={company().slug}
              companies={org.companies()}
              companyId={company().id}
              companyName={company().name}
              canManage={
                org.canManage() ||
                ["owner", "admin"].includes(
                  summaries().find((g) => g.appID === params().graphId)?.role ?? "",
                )
              }
              onChanged={() =>
                void invalidate(queryKeys.companyGraphs(companyId()), queryKeys.entitlements)
              }
              listHref={listHref()}
              hrefFor={(g) => `/orgs/${companyId()}/dittos/${g.appID}`}
              onNavigate={navigate}
            />
          </Show>
        </Show>
      )}
    </Show>
  );
}
