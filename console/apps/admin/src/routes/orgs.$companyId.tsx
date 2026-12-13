import { createFileRoute, Outlet, useLocation } from "@tanstack/solid-router";
import { createEffect, createMemo, Show } from "solid-js";
import { type Company, companyAPI, isManager, queryKeys } from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useAuth, useWorkspace } from "@heyditto/console-core";
import { useCompanyList, useNavigateTo } from "@heyditto/console-features";
import { Chip, ErrorState, PageHeader, PageSkeleton, RoleChip } from "@heyditto/console-ui";

export const Route = createFileRoute("/orgs/$companyId")({ component: OrgLayout });

/** Resolves the organization for the current route, preferring the list (which carries the caller's role). */
export function useOrg() {
  const params = Route.useParams();
  const auth = useAuth();
  const companies = useCompanyList();
  const detail = createQuery(() => ({
    queryKey: queryKeys.company(params().companyId),
    queryFn: () => companyAPI.get(params().companyId),
    enabled:
      companies.isReady() &&
      companies.error() !== undefined &&
      !companies().some((c) => c.id === params().companyId),
  }));
  const retainedDetail = createRetainedQuery({
    query: detail,
    scope: () => `${auth.user()?.userID ?? ""}:${params().companyId}`,
  });
  const company = createMemo<Company | null>(() => {
    const fromList = companies().find((c) => c.id === params().companyId);
    if (fromList) return fromList;
    if (companies.isSuccess()) return null;
    return retainedDetail.data() ?? null;
  });
  return {
    company,
    companyId: () => params().companyId,
    isPending: () => !companies.isReady() || (detail.isPending && detail.isEnabled),
    error: () =>
      companies.error() && !company() ? companies.error() : detail.isError ? detail.error : null,
    canManage: () => {
      const c = company();
      return Boolean(c && (isManager(c.role) || c.kind === "personal"));
    },
    isOwner: () => company()?.role === "owner" || company()?.kind === "personal",
    isTeam: () => company()?.kind === "company",
    companies,
  };
}

const TABS = [
  { to: "", label: "Overview" },
  { to: "/people", label: "People" },
  { to: "/dittos", label: "Spaces" },
  { to: "/access", label: "Access" },
  { to: "/billing", label: "Billing" },
  { to: "/settings", label: "Settings" },
];

function OrgLayout() {
  const org = useOrg();
  const workspace = useWorkspace();
  const location = useLocation();
  const navigate = useNavigateTo();
  createEffect(() => {
    const id = org.companyId();
    if (id && workspace.companyId() !== id && org.companies().some((c) => c.id === id)) {
      workspace.select({ kind: "company", companyId: id });
    }
  });
  const base = () => `/orgs/${org.companyId()}`;
  const isCurrent = (to: string) => {
    const path = location().pathname.replace(/\/$/, "");
    if (to === "") return path === base();
    return path === `${base()}${to}` || path.startsWith(`${base()}${to}/`);
  };
  return (
    <div class="page">
      <Show when={!org.isPending()} fallback={<PageSkeleton />}>
        <Show
          when={org.company()}
          fallback={
            <ErrorState
              title="Organization not found"
              message={
                org.error() instanceof Error
                  ? (org.error() as Error).message
                  : "You may not be a member of this organization."
              }
            />
          }
        >
          {(company) => (
            <>
              <PageHeader
                crumbs={[
                  { label: "Organizations", to: "/" },
                  { label: company().name || `@${company().slug}` },
                ]}
                onNavigate={navigate}
                title={company().name || `@${company().slug}`}
                description={company().description || `@${company().slug}`}
                actions={
                  <span class="cluster">
                    <RoleChip role={company().role || "member"} />
                    <Chip tone={company().kind === "personal" ? "paper" : "ink"}>
                      {company().kind === "personal" ? "personal org" : "team"}
                    </Chip>
                  </span>
                }
              />
              <nav class="subnav" aria-label="Organization sections">
                {TABS.map((tab) => (
                  <a
                    href={`${base()}${tab.to}`}
                    classList={{ active: isCurrent(tab.to) }}
                    aria-current={isCurrent(tab.to) ? "page" : undefined}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey) return;
                      event.preventDefault();
                      navigate(`${base()}${tab.to}`);
                    }}
                  >
                    {tab.label}
                  </a>
                ))}
              </nav>
              <Outlet />
            </>
          )}
        </Show>
      </Show>
    </div>
  );
}
