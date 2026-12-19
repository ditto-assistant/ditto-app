import { createFileRoute } from "@tanstack/solid-router";
import { createRetainedQuery, useAuth } from "@heyditto/console-core";
import { PageHeader } from "@heyditto/console-ui";
import {
  IncomingTransfers,
  InvitationsInbox,
  JoinableOrgs,
  useIncomingTransfers,
  useJoinOptions,
  useMyInvitations,
} from "@heyditto/console-features";
import { Show } from "solid-js";
import { EmptyState } from "@heyditto/console-ui";

export const Route = createFileRoute("/inbox")({ component: InboxPage });

function InboxPage() {
  const auth = useAuth();
  const invitations = useMyInvitations();
  const joinable = useJoinOptions();
  const transfers = useIncomingTransfers();
  const scope = () => auth.user()?.userID;
  const retainedInvitations = createRetainedQuery({ query: invitations, scope });
  const retainedJoinable = createRetainedQuery({ query: joinable, scope });
  const retainedTransfers = createRetainedQuery({ query: transfers, scope });
  const empty = () =>
    retainedInvitations.isReady() &&
    retainedJoinable.isReady() &&
    retainedTransfers.isReady() &&
    (retainedInvitations.data()?.length ?? 0) === 0 &&
    (retainedJoinable.data()?.length ?? 0) === 0 &&
    (retainedTransfers.data()?.length ?? 0) === 0;
  return (
    <div class="page">
      <PageHeader
        kicker="Waiting on you"
        title="Inbox"
        description="Invitations to organizations, teams you can join through your email domain, and Spaces being transferred to you."
      />
      <InvitationsInbox />
      <JoinableOrgs />
      <IncomingTransfers />
      <Show when={empty()}>
        <EmptyState
          title="Nothing waiting"
          description="Invitations, join offers and incoming space transfers show up here."
        />
      </Show>
    </div>
  );
}
