import { createMutation } from "@tanstack/solid-query";
import { Copy, Link2, Mail, Send, Settings2, Trash2, UserPlus } from "lucide-solid";
import { createSignal, For, Show } from "solid-js";
import {
  COMPANY_ROLES,
  type Company,
  companyAPI,
  type CompanyMember,
  isManager,
  joinLinkFor,
  queryKeys,
} from "@heyditto/api-client";
import {
  createQuery,
  createRetainedQuery,
  formatDate,
  formatRelative,
  getDittoAppURL,
  useAuth,
} from "@heyditto/console-core";
import {
  Chip,
  confirm,
  CopyButton,
  Dialog,
  copyText,
  EmptyState,
  errorMessage,
  Field,
  IconButton,
  Input,
  LoadingRows,
  Pill,
  RoleChip,
  Segmented,
  Select,
  StatusChip,
  toast,
  KeyedFor,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

const ROLE_OPTIONS = COMPANY_ROLES.map((role) => ({ value: role, label: role }));
const ROLE_HELP: Record<string, string> = {
  owner: "Everything, including deleting or merging the organization.",
  admin: "Manage people, Spaces, apps and keys. Cannot delete the organization.",
  member: "Read and write the organization's Spaces; mint read-write keys.",
  viewer: "Read the organization's Spaces; mint read-only keys.",
};

export function RoleLegend() {
  return (
    <div class="grid-2">
      <For each={COMPANY_ROLES}>
        {(role) => (
          <div class="cluster small" style={{ "align-items": "flex-start" }}>
            <RoleChip role={role} />
            <span class="muted">{ROLE_HELP[role]}</span>
          </div>
        )}
      </For>
    </div>
  );
}

/** Members table plus the add-member form and pending email invites. */
export function MembersPanel(props: { company: Company; currentUserEmail: string }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const id = () => props.company.id;
  const canManage = () => isManager(props.company.role);
  const members = createQuery(() => ({
    queryKey: queryKeys.companyMembers(id()),
    queryFn: () => companyAPI.members(id()),
  }));
  const invites = createQuery(() => ({
    queryKey: queryKeys.companyInvites(id()),
    queryFn: () => companyAPI.invites(id()),
    enabled: canManage(),
  }));
  const scope = () => `${auth.user()?.userID ?? ""}:${id()}`;
  const retainedMembers = createRetainedQuery({ query: members, scope });
  const retainedInvites = createRetainedQuery({ query: invites, scope });
  const [email, setEmail] = createSignal("");
  const [role, setRole] = createSignal("member");
  const [lastInviteURL, setLastInviteURL] = createSignal("");

  const add = createMutation(() => ({
    mutationFn: () => companyAPI.addMember(id(), { email: email().trim(), role: role() }),
    onSuccess: (result) => {
      setEmail("");
      if (result?.acceptURL) {
        setLastInviteURL(result.acceptURL);
        toast.success("Invitation sent — link ready");
      } else {
        toast.success("Invitation sent");
      }
      void invalidate(
        queryKeys.companyMembers(id()),
        queryKeys.companyInvites(id()),
        queryKeys.companyLifecycle(id()),
      );
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const update = createMutation(() => ({
    mutationFn: (input: { memberId: string; role: string }) =>
      companyAPI.updateMember(id(), input.memberId, input.role),
    onSuccess: () => {
      toast.success("Role updated");
      void invalidate(queryKeys.companyMembers(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const updateMetadata = createMutation(() => ({
    mutationFn: (input: { memberId: string; metadata: Record<string, unknown> | null }) =>
      companyAPI.updateMemberMetadata(id(), input.memberId, input.metadata),
    onSuccess: () => {
      toast.success("Member metadata updated");
      void invalidate(queryKeys.companyMembers(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const remove = createMutation(() => ({
    mutationFn: (memberId: string) => companyAPI.removeMember(id(), memberId),
    onSuccess: () => {
      toast.success("Member removed");
      void invalidate(queryKeys.companyMembers(id()), queryKeys.companyLifecycle(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  // An existing Ditto user invited by email holds an "invited" membership and
  // accepts it in the app: there is no link to rotate, only the email to send again.
  const [resendingMemberId, setResendingMemberId] = createSignal("");
  // The open member-metadata editor: the member whose org-maintained
  // attributes are being edited (external access-control keys).
  const [editingMetadata, setEditingMetadata] = createSignal<{ member: CompanyMember } | null>(
    null,
  );
  const resendMemberInvite = createMutation(() => ({
    mutationFn: (memberId: string) => {
      setResendingMemberId(memberId);
      return companyAPI.resendMemberInvite(id(), memberId);
    },
    onSuccess: () => toast.success("Invite email resent"),
    onError: (cause) => toast.error(errorMessage(cause)),
    onSettled: () => setResendingMemberId(""),
  }));
  const revokeInvite = createMutation(() => ({
    mutationFn: (inviteId: string) => companyAPI.revokeInvite(id(), inviteId),
    onSuccess: () => {
      toast.success("Invite revoked");
      void invalidate(queryKeys.companyInvites(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  // Resending replaces the invite's link, so the response carries the only one
  // that still works: surface it next to the freshly sent email.
  const [resendingId, setResendingId] = createSignal("");
  const resendInvite = createMutation(() => ({
    mutationFn: (inviteId: string) => {
      setResendingId(inviteId);
      return companyAPI.resendInvite(id(), inviteId);
    },
    onSuccess: (invite) => {
      if (invite?.acceptURL) setLastInviteURL(invite.acceptURL);
      toast.success("Invite email resent");
      void invalidate(queryKeys.companyInvites(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
    onSettled: () => setResendingId(""),
  }));

  const active = () => (retainedMembers.data() ?? []).filter((m) => m.status !== "removed");
  const memberLabel = (m: CompanyMember) =>
    m.name || m.email || (m.handle ? `@${m.handle}` : m.userUid);

  return (
    <div class="stack">
      <Show when={canManage()}>
        <div class="stack-sm" style={{ "max-width": "920px" }}>
          <div class="inline-form">
            <Field label="Email address" class="grow">
              <Input
                id="member-invite-email"
                type="email"
                value={email()}
                placeholder="pat@acme.com"
                aria-describedby="member-invite-help"
                onInput={(event) => setEmail(event.currentTarget.value)}
                onKeyDown={(event) => event.key === "Enter" && email().trim() && add.mutate()}
              />
            </Field>
            <Field label="Role" class="narrow">
              <Select
                value={role()}
                onChange={(event) => setRole(event.currentTarget.value)}
                options={ROLE_OPTIONS.filter((o) => o.value !== "owner")}
              />
            </Field>
            <Pill
              tone="dark"
              busy={add.isPending}
              disabled={email().trim().length < 3}
              data-testid="invite-member"
              onClick={() => add.mutate()}
              style={{ height: "44px" }}
            >
              <UserPlus aria-hidden="true" /> Send invite
            </Pill>
          </div>
          <p id="member-invite-help" class="muted small">
            Everyone receives an invite email and joins after accepting it. New users can create a
            Ditto account from the invitation.
          </p>
        </div>
        <Show when={lastInviteURL()}>
          <div class="secret" role="status">
            <div class="lead">
              <strong>Invitation sent</strong>
              <span class="muted">
                They can accept from the email, or you can share this link directly.
              </span>
            </div>
            <code>{lastInviteURL()}</code>
            <CopyButton value={lastInviteURL()} label="invite link" />
          </div>
        </Show>
      </Show>
      <Show when={retainedMembers.isReady()} fallback={<LoadingRows />}>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Status</th>
                <th>Joined</th>
                <Show when={canManage()}>
                  <th />
                </Show>
              </tr>
            </thead>
            <tbody>
              <KeyedFor each={active()} by={(member) => member.id}>
                {(member) => {
                  const isSelf = () =>
                    member().email.toLowerCase() === props.currentUserEmail.toLowerCase();
                  return (
                    <tr>
                      <td>
                        <div class="cluster">
                          <span class="avatar paper">
                            {(memberLabel(member())[0] ?? "?").toUpperCase()}
                          </span>
                          <div class="stack-sm" style={{ gap: "0" }}>
                            <strong>
                              {memberLabel(member())}
                              {isSelf() ? <span class="muted"> (you)</span> : ""}
                            </strong>
                            <span class="tiny muted mono">
                              {member().handle ? `@${member().handle}` : ""}
                              {member().handle && member().email ? " · " : ""}
                              {member().email}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Show
                          when={canManage() && member().role !== "owner"}
                          fallback={<RoleChip role={member().role} />}
                        >
                          <Select
                            aria-label={`Role for ${memberLabel(member())}`}
                            value={member().role}
                            options={ROLE_OPTIONS}
                            disabled={update.isPending}
                            onChange={(event) =>
                              update.mutate({
                                memberId: member().id,
                                role: event.currentTarget.value,
                              })
                            }
                            style={{
                              "min-height": "36px",
                              padding: "6px 30px 6px 10px",
                              width: "auto",
                            }}
                          />
                        </Show>
                      </td>
                      <td>
                        <StatusChip status={member().status} />
                      </td>
                      <td class="tiny muted">{formatDate(member().createdAt)}</td>
                      <Show when={canManage()}>
                        <td class="end">
                          <Show when={member().status === "invited"}>
                            <IconButton
                              label={`Resend invite to ${memberLabel(member())}`}
                              size="sm"
                              data-testid="resend-member-invite"
                              disabled={resendingMemberId() === member().id}
                              onClick={() => resendMemberInvite.mutate(member().id)}
                            >
                              <Send aria-hidden="true" />
                            </IconButton>
                          </Show>
                          <Show when={canManage()} fallback={null}>
                            <IconButton
                              label={`Edit metadata for ${memberLabel(member())}`}
                              size="sm"
                              data-testid="edit-member-metadata"
                              onClick={() => setEditingMetadata({ member: member() })}
                            >
                              <Settings2 aria-hidden="true" />
                            </IconButton>
                          </Show>
                          <Show when={member().role !== "owner"}>
                            <IconButton
                              label={`Remove ${memberLabel(member())}`}
                              size="sm"
                              danger
                              onClick={() =>
                                confirm({
                                  title: `Remove ${memberLabel(member())}?`,
                                  danger: true,
                                  confirmLabel: "Remove",
                                  body: (
                                    <p>
                                      They lose access to every space, app and key this organization
                                      owns.
                                    </p>
                                  ),
                                  onConfirm: () => remove.mutateAsync(member().id),
                                })
                              }
                            >
                              <Trash2 aria-hidden="true" />
                            </IconButton>
                          </Show>
                        </td>
                      </Show>
                    </tr>
                  );
                }}
              </KeyedFor>
            </tbody>
          </table>
        </div>
      </Show>
      <Show when={canManage() && (retainedInvites.data()?.length ?? 0) > 0}>
        <div class="stack-sm">
          <span class="field-label">Pending email invites</span>
          <div class="rows">
            <KeyedFor each={retainedInvites.data()} by={(invite) => invite.id}>
              {(invite) => (
                <div class="row compact">
                  <span class="avatar paper">
                    <Mail aria-hidden="true" />
                  </span>
                  <span class="lead">
                    <strong>{invite().email}</strong>
                    <small>
                      {invite().role} · {invite().status} · expires{" "}
                      {formatRelative(invite().expiresAt, "—")}
                    </small>
                  </span>
                  <span class="trail">
                    <Show when={invite().acceptURL}>
                      <CopyButton value={invite().acceptURL} label="invite link" size="sm" />
                    </Show>
                    <IconButton
                      label={`Resend invite to ${invite().email}`}
                      size="sm"
                      data-testid="resend-invite"
                      disabled={resendingId() === invite().id}
                      onClick={() => resendInvite.mutate(invite().id)}
                    >
                      <Send aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={`Revoke invite for ${invite().email}`}
                      size="sm"
                      danger
                      onClick={() => revokeInvite.mutate(invite().id)}
                    >
                      <Trash2 aria-hidden="true" />
                    </IconButton>
                  </span>
                </div>
              )}
            </KeyedFor>
          </div>
        </div>
      </Show>

      <MemberMetadataEditor
        member={editingMetadata()?.member ?? null}
        onClose={() => setEditingMetadata(null)}
        onSave={(metadata) =>
          updateMetadata.mutate(
            { memberId: editingMetadata()!.member.id, metadata },
            { onSuccess: () => setEditingMetadata(null) },
          )
        }
        saving={updateMetadata.isPending}
      />
    </div>
  );
}

/** Shareable, multi-use join links with an audience and role. */
export function InviteLinksPanel(props: { company: Company }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const id = () => props.company.id;
  const links = createQuery(() => ({
    queryKey: queryKeys.companyInviteLinks(id()),
    queryFn: () => companyAPI.inviteLinks(id()),
  }));
  const retainedLinks = createRetainedQuery({
    query: links,
    scope: () => `${auth.user()?.userID ?? ""}:${id()}`,
  });
  const [audience, setAudience] = createSignal<"domains" | "emails" | "anyone">("domains");
  const [domains, setDomains] = createSignal("");
  const [emails, setEmails] = createSignal("");
  const [role, setRole] = createSignal("member");
  const [expires, setExpires] = createSignal("0");
  const appURL = getDittoAppURL();
  const split = (value: string) =>
    value
      .split(/[,\s]+/)
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
  const create = createMutation(() => ({
    mutationFn: () =>
      companyAPI.createInviteLink(id(), {
        audience: audience(),
        allowedDomains: audience() === "domains" ? split(domains()) : undefined,
        allowedEmails: audience() === "emails" ? split(emails()) : undefined,
        role: role(),
        expiresInDays: Number(expires()) || 0,
      }),
    onSuccess: async (link) => {
      await copyText(joinLinkFor(link, appURL));
      toast.success("Invite link created and copied");
      setDomains("");
      setEmails("");
      void invalidate(queryKeys.companyInviteLinks(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const revoke = createMutation(() => ({
    mutationFn: (linkId: string) => companyAPI.revokeInviteLink(id(), linkId),
    onSuccess: () => {
      toast.success("Link revoked");
      void invalidate(queryKeys.companyInviteLinks(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const ready = () => {
    if (audience() === "domains") return split(domains()).length > 0;
    if (audience() === "emails") return split(emails()).length > 0;
    return true;
  };
  return (
    <div class="stack">
      <p class="muted small">
        A join link lets people add themselves. Scope it to email domains, to a list of addresses,
        or leave it open. Revoke it any time; existing members stay.
      </p>
      <div class="stack">
        <Segmented
          label="Who can redeem"
          value={audience()}
          onChange={setAudience}
          options={[
            { value: "domains", label: "Email domains" },
            { value: "emails", label: "Specific emails" },
            { value: "anyone", label: "Anyone with the link" },
          ]}
        />
        <div class="inline-form">
          <Show when={audience() === "domains"}>
            <Field
              label="Allowed domains"
              class="grow"
              hint="Comma or space separated, e.g. acme.com acme.io"
            >
              <Input
                mono
                value={domains()}
                placeholder="acme.com"
                onInput={(event) => setDomains(event.currentTarget.value)}
              />
            </Field>
          </Show>
          <Show when={audience() === "emails"}>
            <Field label="Allowed emails" class="grow" hint="Comma or space separated.">
              <Input
                mono
                value={emails()}
                placeholder="pat@acme.com, sam@acme.com"
                onInput={(event) => setEmails(event.currentTarget.value)}
              />
            </Field>
          </Show>
          <Field label="Role" class="narrow">
            <Select
              value={role()}
              onChange={(event) => setRole(event.currentTarget.value)}
              options={ROLE_OPTIONS.filter((o) => o.value !== "owner")}
            />
          </Field>
          <Field label="Expires" class="narrow">
            <Select
              value={expires()}
              onChange={(event) => setExpires(event.currentTarget.value)}
              options={[
                { value: "0", label: "Never" },
                { value: "1", label: "1 day" },
                { value: "7", label: "7 days" },
                { value: "30", label: "30 days" },
              ]}
            />
          </Field>
          <Pill
            tone="dark"
            busy={create.isPending}
            disabled={!ready()}
            onClick={() => create.mutate()}
            style={{ height: "44px" }}
          >
            <Link2 aria-hidden="true" /> Create link
          </Pill>
        </div>
      </div>
      <Show when={retainedLinks.isReady()} fallback={<LoadingRows rows={2} />}>
        <Show
          when={(retainedLinks.data()?.length ?? 0) > 0}
          fallback={<p class="muted small">No join links yet.</p>}
        >
          <div class="rows">
            <KeyedFor each={retainedLinks.data()} by={(link) => link.id}>
              {(link) => (
                <div class="row compact">
                  <span class="avatar paper">
                    <Link2 aria-hidden="true" />
                  </span>
                  <span class="lead">
                    <strong class="cluster">
                      {link().audience === "anyone"
                        ? "Anyone with the link"
                        : link().audience === "domains"
                          ? link()
                              .allowedDomains.map((d) => `@${d}`)
                              .join(", ")
                          : link().allowedEmails.join(", ")}
                      <RoleChip role={link().role} />
                      <Show when={!link().active}>
                        <Chip tone="coral">{link().revokedAt ? "revoked" : "expired"}</Chip>
                      </Show>
                    </strong>
                    <small>
                      Used {link().useCount}× · created {formatDate(link().createdAt)}
                      {link().expiresAt ? ` · expires ${formatDate(link().expiresAt)}` : ""}
                    </small>
                  </span>
                  <span class="trail">
                    <Show when={link().active}>
                      <IconButton
                        label="Copy join link"
                        size="sm"
                        onClick={() =>
                          void copyText(joinLinkFor(link(), appURL)).then(() =>
                            toast.success("Link copied"),
                          )
                        }
                      >
                        <Copy aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        label="Revoke join link"
                        size="sm"
                        danger
                        onClick={() => revoke.mutate(link().id)}
                      >
                        <Trash2 aria-hidden="true" />
                      </IconButton>
                    </Show>
                  </span>
                </div>
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
    </div>
  );
}

/** Verified-email domain allowlist: people at these domains can join themselves. */
export function DomainsPanel(props: { company: Company }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const id = () => props.company.id;
  const domains = createQuery(() => ({
    queryKey: queryKeys.companyDomains(id()),
    queryFn: () => companyAPI.domains(id()),
  }));
  const retainedDomains = createRetainedQuery({
    query: domains,
    scope: () => `${auth.user()?.userID ?? ""}:${id()}`,
  });
  const [domain, setDomain] = createSignal("");
  const [role, setRole] = createSignal("member");
  const add = createMutation(() => ({
    mutationFn: () =>
      companyAPI.addDomain(id(), { domain: domain().trim().toLowerCase(), autoJoinRole: role() }),
    onSuccess: () => {
      toast.success("Domain added");
      setDomain("");
      void invalidate(queryKeys.companyDomains(id()), queryKeys.companyLifecycle(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const remove = createMutation(() => ({
    mutationFn: (domainId: string) => companyAPI.removeDomain(id(), domainId),
    onSuccess: () => {
      toast.success("Domain removed");
      void invalidate(queryKeys.companyDomains(id()), queryKeys.companyLifecycle(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <div class="stack">
      <p class="muted small">
        Anyone who signs in to Ditto with a verified email at an allowed domain can join this
        organization with the role you choose.
      </p>
      <div class="inline-form">
        <Field label="Domain" class="grow">
          <Input
            mono
            value={domain()}
            placeholder="acme.com"
            onInput={(event) => setDomain(event.currentTarget.value)}
            onKeyDown={(event) => event.key === "Enter" && domain().includes(".") && add.mutate()}
          />
        </Field>
        <Field label="Auto-join role" class="narrow">
          <Select
            value={role()}
            onChange={(event) => setRole(event.currentTarget.value)}
            options={ROLE_OPTIONS.filter((o) => o.value !== "owner")}
          />
        </Field>
        <Pill
          tone="dark"
          busy={add.isPending}
          disabled={!domain().includes(".")}
          onClick={() => add.mutate()}
          style={{ height: "44px" }}
        >
          Allow domain
        </Pill>
      </div>
      <Show when={retainedDomains.isReady()} fallback={<LoadingRows rows={1} />}>
        <Show
          when={(retainedDomains.data()?.length ?? 0) > 0}
          fallback={<p class="muted small">No domains allowed yet.</p>}
        >
          <div class="rows">
            <KeyedFor each={retainedDomains.data()} by={(item) => item.domain}>
              {(item) => (
                <div class="row compact">
                  <span class="avatar paper">@</span>
                  <span class="lead">
                    <strong class="mono">{item().domain}</strong>
                    <small>joins as {item().autoJoinRole}</small>
                  </span>
                  <span class="trail">
                    <IconButton
                      label={`Remove ${item().domain}`}
                      size="sm"
                      danger
                      onClick={() => remove.mutate(item().id)}
                    >
                      <Trash2 aria-hidden="true" />
                    </IconButton>
                  </span>
                </div>
              )}
            </KeyedFor>
          </div>
        </Show>
      </Show>
    </div>
  );
}

/** Members asking to connect an MCP server to organization Spaces. */
export function MCPRequestsPanel(props: { company: Company }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const id = () => props.company.id;
  const requests = createQuery(() => ({
    queryKey: queryKeys.companyMCPRequests(id()),
    queryFn: () => companyAPI.mcpConnectionRequests(id()),
  }));
  const retainedRequests = createRetainedQuery({
    query: requests,
    scope: () => `${auth.user()?.userID ?? ""}:${id()}`,
  });
  const review = createMutation(() => ({
    mutationFn: (input: { requestId: string; status: "approved" | "denied" }) =>
      companyAPI.reviewMCPConnectionRequest(id(), input.requestId, input.status),
    onSuccess: (_, input) => {
      toast.success(input.status === "approved" ? "Connection approved" : "Connection removed");
      void invalidate(queryKeys.companyMCPRequests(id()));
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return (
    <Show when={retainedRequests.isReady()} fallback={<LoadingRows rows={2} />}>
      <Show
        when={(retainedRequests.data()?.length ?? 0) > 0}
        fallback={
          <EmptyState
            title="No MCP connection requests"
            description="When a member asks to connect an MCP server to an organization space, the request lands here for approval."
          />
        }
      >
        <div class="rows">
          <KeyedFor each={retainedRequests.data()} by={(request) => request.id}>
            {(request) => (
              <div class="row">
                <span class="avatar paper">MCP</span>
                <span class="lead">
                  <strong>
                    {request().mcpServerName}
                    <span class="muted">
                      {" "}
                      · requested by {request().requesterName || request().requesterEmail}
                    </span>
                  </strong>
                  <small>
                    {request().mcpServerDescription || request().mcpServerId} ·{" "}
                    {formatRelative(request().requestedAt)}
                  </small>
                </span>
                <span class="trail">
                  <StatusChip status={request().status} />
                  <Show
                    when={request().status === "pending"}
                    fallback={
                      <Pill
                        size="sm"
                        tone="danger"
                        disabled={review.isPending}
                        onClick={() => review.mutate({ requestId: request().id, status: "denied" })}
                      >
                        Remove access
                      </Pill>
                    }
                  >
                    <Pill
                      size="sm"
                      tone="dark"
                      disabled={review.isPending}
                      onClick={() => review.mutate({ requestId: request().id, status: "approved" })}
                    >
                      Approve
                    </Pill>
                    <Pill
                      size="sm"
                      tone="ghost"
                      disabled={review.isPending}
                      onClick={() => review.mutate({ requestId: request().id, status: "denied" })}
                    >
                      Deny
                    </Pill>
                  </Show>
                </span>
              </div>
            )}
          </KeyedFor>
        </div>
      </Show>
    </Show>
  );
}

const METADATA_EXAMPLE = '{"team": "platform", "jira": "DITTO-1"}';

/**
 * Edits one member's org-maintained metadata: the JSON object external
 * access-control systems read over the Admin API. Ditto treats it as opaque;
 * the editor enforces only that it round-trips as an object.
 */
function memberDisplayName(m: CompanyMember) {
  return m.name || m.handle || m.email || "member";
}

export function MemberMetadataEditor(props: {
  member: CompanyMember | null;
  onClose: () => void;
  onSave: (metadata: Record<string, unknown> | null) => void;
  saving: boolean;
}) {
  const [text, setText] = createSignal("");
  const draft = () => (props.member ? JSON.stringify(props.member.metadata ?? {}, null, 2) : "");
  // Re-seed the draft whenever the editor (re)opens: a closed editor resets
  // the tracked member, so reopening the SAME member after Cancel rebuilds
  // the draft from the member's current metadata instead of the discarded
  // text — and a save-on-reopen can never write a canceled draft.
  let seededFor = "";
  let wasOpen = false;
  const seeded = () => {
    const open = props.member !== null;
    const id = props.member?.id ?? "";
    if (open && (!wasOpen || id !== seededFor)) {
      seededFor = id;
      setText(draft());
    }
    wasOpen = open;
    return text();
  };
  const parsed = (): Record<string, unknown> | null | undefined => {
    const raw = seeded().trim();
    if (!raw) return {};
    try {
      const value = JSON.parse(raw);
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
      return undefined;
    } catch {
      return undefined;
    }
  };
  const error = () => {
    const metadata = parsed();
    if (metadata === undefined) return "Metadata must be a JSON object.";
    return "";
  };
  return (
    <Dialog
      open={props.member !== null}
      onClose={props.onClose}
      title={`Member metadata — ${props.member ? memberDisplayName(props.member) : ""}`}
      foot={
        <>
          <Pill tone="ghost" onClick={props.onClose}>
            Cancel
          </Pill>
          <Pill
            tone="dark"
            busy={props.saving}
            disabled={props.saving || !!error()}
            onClick={() => props.onSave(parsed() ?? {})}
          >
            Save metadata
          </Pill>
        </>
      }
    >
      <div class="stack-sm">
        <Field
          label="Metadata (JSON object)"
          hint={`Org-maintained attributes for external access control. Clear the editor and save to reset to {}. Example: ${METADATA_EXAMPLE}`}
        >
          <textarea
            class="input mono"
            rows={6}
            spellcheck={false}
            data-testid="member-metadata-editor"
            value={seeded()}
            onInput={(event) => setText(event.currentTarget.value)}
            style={{ "font-family": "var(--font-mono, monospace)", "min-height": "9rem" }}
          />
        </Field>
        <Show when={error()}>
          <span class="tiny" style={{ color: "var(--coral-11, #b4523f)" }}>
            {error()}
          </span>
        </Show>
      </div>
    </Dialog>
  );
}
