import { createFileRoute } from "@tanstack/solid-router";
import { ReviewRunPage, useNavigateTo } from "@heyditto/console-features";

export const Route = createFileRoute("/review/runs/$runId")({ component: ReviewRunRoute });

function ReviewRunRoute() {
  const params = Route.useParams();
  const navigate = useNavigateTo();
  return <ReviewRunPage runId={params().runId} navigate={navigate} />;
}
