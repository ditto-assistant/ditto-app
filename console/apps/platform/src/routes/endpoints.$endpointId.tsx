import { createFileRoute } from "@tanstack/solid-router";
import { createMemo, Show } from "solid-js";
import { inferenceAPI, queryKeys } from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  getInferenceBase,
  isManagerRole,
  useAuth,
  useWorkspace,
} from "@heyditto/console-core";
import {
  EndpointDetail,
  type EndpointActivityView,
  type EndpointDetailTab,
  type EndpointPlace,
  type EndpointSection,
  EndpointStatusChip,
  resolveEndpointPlace,
  useCompanyList,
  useEndpoints,
  useNavigateTo,
} from "@heyditto/console-features";
import { ErrorState, PageHeader, PageSkeleton } from "@heyditto/console-ui";

/**
 * `?tab=behavior&section=model` names a place on the endpoint; `&view=` names
 * an Activity view. Every move on the page is written back here (replacing
 * the history entry), so a hard refresh reopens the same place.
 *
 * The section list and its retired aliases live with the sections themselves,
 * in `endpointTabs`. This file used to keep a second copy, which a rename had
 * to remember to edit — and an unknown value here does not fail anything, it
 * just quietly opens Connect instead of the section the link named.
 */
type EndpointSearch = {
  tab?: EndpointDetailTab;
  section?: EndpointSection;
  view?: EndpointActivityView;
};

export const Route = createFileRoute("/endpoints/$endpointId")({
  component: EndpointPage,
  validateSearch: (search: Record<string, unknown>): EndpointSearch => {
    // The hash is not part of the search, but a retired
    // `?tab=settings#endpoint-settings-privacy` needs it to find its section.
    const hash = typeof window === "undefined" ? "" : window.location.hash;
    const place = resolveEndpointPlace(search, hash);
    return place ? { tab: place.tab, section: place.section, view: place.view } : {};
  },
});

function EndpointPage() {
  const params = Route.useParams();
  const search = Route.useSearch();
  const workspace = useWorkspace();
  const auth = useAuth();
  const companies = useCompanyList();
  const navigate = useNavigateTo();
  const routeNavigate = Route.useNavigate();
  const place = createMemo<EndpointPlace | undefined>(() => {
    const current = search();
    return current.tab
      ? { tab: current.tab, section: current.section, view: current.view }
      : undefined;
  });
  const scoped = useEndpoints(() => workspace.companyId());
  const scopedRetained = createRetainedQuery({
    query: scoped,
    scope: () => `${workspace.companyId()}:${params().endpointId}`,
  });
  // The endpoint may live in a different context than the switcher; fall back to the caller's full list.
  const mine = createQuery(() => ({
    queryKey: [...queryKeys.endpoints(""), auth.user()?.userID ?? ""],
    queryFn: () => inferenceAPI.list(""),
    enabled:
      scopedRetained.isReady() &&
      !(scopedRetained.data()?.endpoints ?? []).some((e) => e.id === params().endpointId),
  }));
  const mineRetained = createRetainedQuery({ query: mine, scope: () => params().endpointId });
  const endpoint = createMemo(
    () =>
      (scopedRetained.data()?.endpoints ?? []).find((e) => e.id === params().endpointId) ??
      (mineRetained.data()?.endpoints ?? []).find((e) => e.id === params().endpointId) ??
      null,
  );
  const mayManageCompany = () => {
    const id = endpoint()?.companyId;
    if (!id) return true;
    const owner = companies().find((c) => c.id === id);
    return owner?.kind === "personal" || isManagerRole(owner?.role);
  };
  const baseUrl = () =>
    scopedRetained.data()?.baseUrl ?? mineRetained.data()?.baseUrl ?? `${getInferenceBase()}/v1`;
  const pending = () =>
    (!scopedRetained.isReady() && scopedRetained.isPending()) ||
    (mine.isEnabled && !mineRetained.isReady() && mineRetained.isPending());
  return (
    <div class="page">
      <Show
        when={!pending()}
        fallback={
          <div role="status" aria-busy="true">
            <p>Loading endpoint…</p>
            <PageSkeleton />
          </div>
        }
      >
        <Show
          when={endpoint()}
          fallback={
            <ErrorState
              title="Endpoint not found"
              message="It may have been deleted, or it belongs to a context you cannot see."
              onRetry={() => navigate("/endpoints")}
            />
          }
        >
          {(current) => (
            <>
              <PageHeader
                crumbs={[
                  { label: "Endpoints", to: "/endpoints" },
                  { label: current().name || current().slug },
                ]}
                onNavigate={navigate}
                title={current().name || current().slug}
                description={`model = "${current().slug}" · ${current().companyId ? (companies().find((c) => c.id === current().companyId)?.name ?? "organization") : "personal"}`}
                actions={<EndpointStatusChip endpoint={current()} />}
              />
              <EndpointDetail
                viewerId={auth.user()?.userID}
                place={place()}
                onPlaceChange={(next) =>
                  void routeNavigate({
                    search: (prev: Record<string, unknown>) => ({
                      ...prev,
                      tab: next.tab,
                      section: next.section,
                      view: next.view,
                    }),
                    hash: "",
                    replace: true,
                    // Switching a section or view keeps the reader where they
                    // are; a reset threw them to the top of a long tab.
                    resetScroll: false,
                  })
                }
                endpoint={current()}
                baseUrl={baseUrl()}
                companyId={current().companyId ?? ""}
                companies={companies()}
                canManage={mayManageCompany()}
                onDeleted={() => navigate("/endpoints")}
              />
            </>
          )}
        </Show>
      </Show>
    </div>
  );
}
