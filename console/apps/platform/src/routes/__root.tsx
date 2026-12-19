import { createRootRoute, Outlet } from "@tanstack/solid-router";
import {
  ArrowRightLeft,
  Bot,
  GitPullRequest,
  Database,
  KeyRound,
  Link2,
  LayoutGrid,
  Server,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-solid";
import { ConsoleFrame } from "@heyditto/console-features";

export const Route = createRootRoute({
  component: DeveloperRoot,
  notFoundComponent: () => (
    <div class="page">
      <header class="page-head">
        <span class="kicker">404</span>
        <h1 class="display">Nothing here.</h1>
        <p>
          That page does not exist in the Developer console. <a href="/">Back to the overview</a>.
        </p>
      </header>
    </div>
  ),
});

function DeveloperRoot() {
  return (
    <ConsoleFrame
      kind="developer"
      requireTerms
      personalLabel="Personal Ditto"
      companyFilter={(company) =>
        company.kind === "personal" ||
        company.role === "owner" ||
        company.role === "admin" ||
        company.role === "member"
      }
      nav={() => [
        { to: "/review", label: "Review", icon: GitPullRequest, group: "Build" },
        {
          to: "/",
          label: "Overview",
          icon: Sparkles,
          match: "/",
          mobile: true,
        },
        {
          to: "/endpoints",
          label: "Endpoints",
          icon: Server,
          mobile: true,
          group: "Build",
        },
        {
          to: "/apps",
          label: "Apps",
          icon: LayoutGrid,
          mobile: true,
          group: "Build",
        },
        {
          to: "/dittos",
          label: "Spaces",
          icon: Database,
          mobile: true,
          group: "Build",
        },
        {
          to: "/keys",
          label: "Provider keys",
          icon: KeyRound,
          group: "Connect",
        },
        {
          to: "/mcp",
          label: "Tool servers",
          icon: Link2,
          group: "Connect",
        },
        {
          to: "/agents",
          label: "Agents & keys",
          icon: Bot,
          group: "Connect",
        },
        {
          to: "/approvals",
          label: "Approvals",
          icon: ShieldCheck,
          group: "Connect",
        },
        {
          to: "/credits",
          label: "Credits & usage",
          icon: Wallet,
          group: "Account",
        },
        {
          to: "/move",
          label: "Move resources",
          icon: ArrowRightLeft,
          group: "Account",
        },
        {
          to: "/templates",
          label: "Templates",
          icon: Sparkles,
          group: "Account",
        },
      ]}
    >
      <Outlet />
    </ConsoleFrame>
  );
}
