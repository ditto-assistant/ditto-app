import { createMutation } from "@tanstack/solid-query";
import { createFileRoute } from "@tanstack/solid-router";
import { Building2 } from "lucide-solid";
import { Show } from "solid-js";
import { companyAPI, queryKeys } from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useAuth } from "@heyditto/console-core";
import { useInvalidate, useNavigateTo } from "@heyditto/console-features";
import {
  EmptyState,
  errorMessage,
  LoadingRows,
  PageHeader,
  Pill,
  toast,
} from "@heyditto/console-ui";

export const Route = createFileRoute("/join/$token")({ component: JoinPage });

function JoinPage() {
  const params = Route.useParams();
  const auth = useAuth();
  const navigate = useNavigateTo();
  const invalidate = useInvalidate();
  const info = createQuery(() => ({
    queryKey: ["invite-link-info", params().token],
    queryFn: () => companyAPI.inviteLinkInfo(params().token),
  }));
  const retainedInfo = createRetainedQuery({
    query: info,
    scope: () => `${auth.user()?.userID ?? ""}:${params().token}`,
  });
  const invite = retainedInfo.data;
  const redeem = createMutation(() => ({
    mutationFn: () => companyAPI.redeemInviteLink(params().token),
    onSuccess: async (result) => {
      await invalidate(queryKeys.companies);
      toast.success(`Welcome to ${invite()?.companyName || `@${result.companySlug}`}`);
      navigate(result.companyID ? `/orgs/${result.companyID}` : "/");
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="page">
      <PageHeader
        kicker="Join link"
        title={invite()?.companyName ? `Join ${invite()!.companyName}` : "Join an organization"}
      />
      <Show
        when={retainedInfo.isReady()}
        fallback={
          info.isError ? (
            <EmptyState
              icon={<Building2 aria-hidden="true" />}
              title="Unable to load this link"
              description={errorMessage(info.error)}
            />
          ) : (
            <LoadingRows rows={1} />
          )
        }
      >
        <Show
          when={invite()?.valid}
          fallback={
            <EmptyState
              icon={<Building2 aria-hidden="true" />}
              title="This link no longer works"
              description={`The invite for ${invite()?.companyName || "this organization"} was revoked or expired. Ask a manager for a fresh one.`}
            />
          }
        >
          <div class="panel">
            <div class="panel-body">
              <p>
                You were invited to join <strong>{invite()?.companyName}</strong> (@
                {invite()?.companySlug}). Joining gives you access to the organization's Spaces
                according to the role on this link.
              </p>
              <div class="form-foot">
                <Pill tone="dark" busy={redeem.isPending} onClick={() => redeem.mutate()}>
                  <Building2 aria-hidden="true" /> Join organization
                </Pill>
              </div>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
}
