import { createRootRoute, Outlet } from "@tanstack/solid-router";
import { Building2, Inbox, LayoutGrid, Sparkles, Wallet } from "lucide-solid";
import { ConsoleFrame } from "@heyditto/console-features";

export const Route = createRootRoute({
  component: AdminRoot,
  notFoundComponent: () => (
    <div class="page">
      <header class="page-head">
        <span class="kicker">404</span>
        <h1 class="display">Nothing here.</h1>
        <p>
          That page does not exist in the Admin console. <a href="/">Back to organizations</a>.
        </p>
      </header>
    </div>
  ),
});

function AdminRoot() {
  return (
    <ConsoleFrame
      kind="admin"
      personalLabel="All organizations"
      nav={({ companyId }) => [
        {
          to: "/",
          label: "Organizations",
          icon: Building2,
          match: "/",
          mobile: true,
        },
        ...(companyId
          ? [
              {
                to: `/orgs/${companyId}`,
                label: "Organization",
                icon: LayoutGrid,
                match: `/orgs/${companyId}`,
                mobile: true,
              },
            ]
          : []),
        { to: "/spend", label: "Spend", icon: Wallet, match: "/spend", mobile: true },
        { to: "/inbox", label: "Inbox", icon: Inbox, mobile: true },
        { to: "/templates", label: "Templates", icon: Sparkles, mobile: true },
      ]}
      // Spend follows the switcher; every other page is scoped to the old context.
      onContextChange={(navigate) => {
        if (window.location.pathname !== "/spend") navigate("/");
      }}
    >
      <Outlet />
    </ConsoleFrame>
  );
}
