import { createMutation } from "@tanstack/solid-query";
import { ArrowRightLeft, Building2, Mail } from "lucide-solid";
import { For } from "solid-js";
import { companyAPI, graphAPI, queryKeys } from "@heyditto/api-client";
import { formatRelative, useAuth } from "@heyditto/console-core";
import { confirm, errorMessage, Notice, Pill, QueryView, toast } from "@heyditto/console-ui";
import {
  useIncomingTransfers,
  useInvalidate,
  useJoinOptions,
  useMyInvitations,
  useCompanyList,
} from "../hooks";

/** Pending invitations to join organizations, with accept/decline. */
export function InvitationsInbox() {
  const auth = useAuth();
  const invitations = useMyInvitations();
  const invalidate = useInvalidate();
  const respond = createMutation(() => ({
    mutationFn: (input: { companyId: string; accept: boolean }) =>
      input.accept
        ? companyAPI.acceptMembership(input.companyId)
        : companyAPI.declineMembership(input.companyId),
    onSuccess: (_, input) => {
      toast.success(input.accept ? "You joined the organization" : "Invitation declined");
      void invalidate(queryKeys.myInvitations, queryKeys.companies);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <QueryView
      query={invitations}
      scope={() => auth.user()?.userID}
      empty={(rows) => rows.length === 0}
    >
      {(rows) => (
        <div class="stack">
          <For each={rows()}>
            {(invite) => (
              <Notice
                tone="coral"
                icon={<Mail aria-hidden="true" />}
                title={`${invite.inviterUsername ? `@${invite.inviterUsername}` : invite.inviterEmail || "Someone"} invited you to join ${invite.companyName || `@${invite.companySlug}`}`}
                actions={
                  <>
                    <Pill
                      tone="dark"
                      size="sm"
                      disabled={respond.isPending}
                      onClick={() => respond.mutate({ companyId: invite.companyID, accept: true })}
                    >
                      Accept as {invite.role}
                    </Pill>
                    <Pill
                      tone="ghost"
                      size="sm"
                      disabled={respond.isPending}
                      onClick={() => respond.mutate({ companyId: invite.companyID, accept: false })}
                    >
                      Decline
                    </Pill>
                  </>
                }
              >
                Invited {formatRelative(invite.createdAt)}.
              </Notice>
            )}
          </For>
        </div>
      )}
    </QueryView>
  );
}

/** Organizations the caller may join through their verified email domain. */
export function JoinableOrgs() {
  const auth = useAuth();
  const options = useJoinOptions();
  const companies = useCompanyList();
  const invalidate = useInvalidate();
  // The allowlist match is about the email domain, so it also fires for the
  // organization's own owner and members; only offer orgs the caller is not in.
  const joinable = (rows: NonNullable<typeof options.data>) => {
    const memberOf = new Set(companies().map((company) => company.id));
    return rows.filter((option) => !memberOf.has(option.id));
  };
  const join = createMutation(() => ({
    mutationFn: (companyId: string) => companyAPI.joinByDomain(companyId),
    onSuccess: () => {
      toast.success("Welcome aboard");
      void invalidate(queryKeys.joinOptions, queryKeys.companies);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <QueryView
      query={options}
      scope={() => auth.user()?.userID}
      empty={(rows) => joinable(rows).length === 0}
    >
      {(rows) => (
        <div class="stack">
          <For each={joinable(rows())}>
            {(option) => (
              <Notice
                tone="green"
                icon={<Building2 aria-hidden="true" />}
                title={`You can join ${option.name || `@${option.slug}`}`}
                actions={
                  <Pill
                    tone="dark"
                    size="sm"
                    disabled={join.isPending}
                    onClick={() => join.mutate(option.id)}
                  >
                    Join as {option.autoJoinRole}
                  </Pill>
                }
              >
                Your email domain is on this organization's allowlist.
              </Notice>
            )}
          </For>
        </div>
      )}
    </QueryView>
  );
}

/** Space transfers addressed to the caller (or an organization they manage). */
export function IncomingTransfers() {
  const auth = useAuth();
  const transfers = useIncomingTransfers();
  const invalidate = useInvalidate();
  const respond = createMutation(() => ({
    mutationFn: (input: { transferId: number; accept: boolean }) =>
      input.accept
        ? graphAPI.acceptTransfer(input.transferId)
        : graphAPI.declineTransfer(input.transferId),
    onSuccess: (_, input) => {
      toast.success(input.accept ? "Space transferred to you" : "Transfer declined");
      void invalidate(queryKeys.incomingTransfers, queryKeys.graphs, queryKeys.companies);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <QueryView
      query={transfers}
      scope={() => auth.user()?.userID}
      empty={(rows) => rows.length === 0}
    >
      {(rows) => (
        <div class="stack">
          <For each={rows()}>
            {(transfer) => (
              <Notice
                icon={<ArrowRightLeft aria-hidden="true" />}
                title={`${transfer.fromUsername ? `@${transfer.fromUsername}` : transfer.fromEmail || "Someone"} wants to transfer “${transfer.graphName || transfer.appID}”${transfer.targetType === "company" && transfer.companyName ? ` to ${transfer.companyName}` : " to you"}`}
                actions={
                  <>
                    <Pill
                      tone="dark"
                      size="sm"
                      disabled={respond.isPending}
                      onClick={() =>
                        confirm({
                          title: "Accept this space?",
                          body: (
                            <p>
                              You become the owner of{" "}
                              <strong>{transfer.graphName || transfer.appID}</strong>, including its
                              memories and keys. The previous owner loses management access.
                            </p>
                          ),
                          confirmLabel: "Accept transfer",
                          onConfirm: () =>
                            respond.mutateAsync({ transferId: transfer.transferId, accept: true }),
                        })
                      }
                    >
                      Accept
                    </Pill>
                    <Pill
                      tone="ghost"
                      size="sm"
                      disabled={respond.isPending}
                      onClick={() =>
                        respond.mutate({ transferId: transfer.transferId, accept: false })
                      }
                    >
                      Decline
                    </Pill>
                  </>
                }
              >
                Expires {formatRelative(transfer.expiresAt, "later")}.
              </Notice>
            )}
          </For>
        </div>
      )}
    </QueryView>
  );
}
