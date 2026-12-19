import { createFileRoute } from "@tanstack/solid-router";
import { createEffect, createMemo, Show } from "solid-js";
import { appAPI, type AppResponse, type Company, isManager } from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useAuth, useWorkspace } from "@heyditto/console-core";
import { AppDetail, useApps, useCompanyList, useNavigateTo } from "@heyditto/console-features";
import { ErrorState, PageHeader, PageSkeleton } from "@heyditto/console-ui";

export const Route = createFileRoute("/apps/$appId")({ component: AppPage });

function AppPage() {
  const params = Route.useParams();
  const workspace = useWorkspace();
  const auth = useAuth();
  const companies = useCompanyList();
  const navigate = useNavigateTo();
  const apps = useApps(() => workspace.companyId());
  const appsRetained = createRetainedQuery({
    query: apps,
    scope: () => `${auth.user()?.userID}:${workspace.companyId()}:${params().appId}`,
  });
  const inContext = createMemo(
    () => (appsRetained.data() ?? []).find((a) => a.appID === params().appId) ?? null,
  );
  // The link may come from another context (or a bookmark): look the app up
  // across every organization the caller can build in and switch to its owner.
  const lookup = createQuery(() => ({
    queryKey: [
      "apps",
      "locate",
      auth.user()?.userID,
      params().appId,
      companies()
        .map((c) => c.id)
        .join(","),
    ],
    enabled:
      companies().length > 0 && !inContext() && (!workspace.companyId() || appsRetained.isReady()),
    queryFn: async (): Promise<{ company: Company; app: AppResponse } | null> => {
      const candidates = companies().filter((c) => c.kind === "personal" || isManager(c.role));
      let failed = false;
      const results = await Promise.all(
        candidates.map(async (company) => {
          try {
            const list = await appAPI.listForCompany(company.id);
            const app = list.find((a) => a.appID === params().appId);
            return app ? { company, app } : null;
          } catch {
            failed = true;
            return null;
          }
        }),
      );
      const found = results.find((r) => r !== null);
      if (!found && failed) throw new Error("Could not check every organization.");
      return found ?? null;
    },
  }));
  const lookupRetained = createRetainedQuery({
    query: lookup,
    scope: () =>
      `${auth.user()?.userID}:${params().appId}:${companies()
        .map((company) => company.id)
        .join(",")}`,
  });
  createEffect(() => {
    const found = lookupRetained.data();
    if (
      !inContext() &&
      found &&
      !(found.company.kind === "personal" && !workspace.companyId()) &&
      workspace.companyId() !== found.company.id
    ) {
      workspace.select({ kind: "company", companyId: found.company.id });
    }
  });
  const app = createMemo(() => inContext() ?? lookupRetained.data()?.app ?? null);
  const failed = () => apps.isError || lookup.isError;
  const pending = () =>
    (workspace.companyId() !== "" && !appsRetained.isReady() && appsRetained.isPending()) ||
    (lookup.isEnabled && !lookupRetained.isReady() && lookupRetained.isPending());
  return (
    <div class="page">
      <Show when={!pending()} fallback={<PageSkeleton />}>
        <Show
          when={app()}
          fallback={
            <ErrorState
              title={failed() ? "Could not load app" : "App not found"}
              message={
                failed()
                  ? "Could not check every organization. Try again."
                  : "It may have been deleted, or it belongs to an organization you cannot manage."
              }
              onRetry={() => {
                if (!failed()) return navigate("/apps");
                if (apps.isError) void apps.refetch();
                if (lookup.isError) void lookup.refetch();
              }}
            />
          }
        >
          {(current) => (
            <>
              <PageHeader
                crumbs={[
                  { label: "Apps", to: "/apps" },
                  { label: current().name || current().appID },
                ]}
                onNavigate={navigate}
                title={current().name || current().appID}
                description={`Owned by ${workspace.activeCompany()?.name ?? lookupRetained.data()?.company.name ?? "your organization"}.`}
              />
              <AppDetail
                app={current()}
                companyId={workspace.companyId() || (lookupRetained.data()?.company.id ?? "")}
                companies={companies()}
                canManage={workspace.canManage()}
                onDeleted={() => navigate("/apps")}
              />
            </>
          )}
        </Show>
      </Show>
    </div>
  );
}
