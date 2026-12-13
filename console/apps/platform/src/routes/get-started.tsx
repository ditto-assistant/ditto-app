import { createFileRoute } from "@tanstack/solid-router";
import { DeveloperGetStartedPage, useNavigateTo } from "@heyditto/console-features";

export const Route = createFileRoute("/get-started")({ component: GetStartedPage });

/** Always reachable, so the landing site, docs and the app can link straight to setup. */
function GetStartedPage() {
  const navigate = useNavigateTo();
  return <DeveloperGetStartedPage onExit={() => navigate("/")} />;
}
