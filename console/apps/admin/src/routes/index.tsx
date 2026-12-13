import { createFileRoute } from "@tanstack/solid-router";
import { Building2, ChevronRight, Plus, Users } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import { isManager } from "@heyditto/api-client";
import { useWorkspace } from "@heyditto/console-core";
import {
  CreateOrgDialog,
  IncomingTransfers,
  InvitationsInbox,
  JoinableOrgs,
  useCompanyList,
  useNavigateTo,
} from "@heyditto/console-features";
import {
  Chip,
  EmptyState,
  ErrorState,
  LoadingRows,
  PageHeader,
  Pill,
  RoleChip,
} from "@heyditto/console-ui";

export const Route = createFileRoute("/")({ component: OrganizationsPage });

function OrganizationsPage() {
  const companies = useCompanyList();
  const workspace = useWorkspace();
  const navigate = useNavigateTo();
  const [creating, setCreating] = createSignal(false);
  const list = createMemo(() => companies());
  const managed = createMemo(() =>
    list().filter((c) => isManager(c.role) || c.kind === "personal"),
  );
  const member = createMemo(() =>
    list().filter((c) => !isManager(c.role) && c.kind !== "personal"),
  );
  const open = (id: string) => {
    workspace.select({ kind: "company", companyId: id });
    navigate(`/orgs/${id}`);
  };
  const card = (company: typeof list extends () => Array<infer T> ? T : never) => (
    <button
      type="button"
      class="row"
      onClick={() => open(company.id)}
      style={{
        width: "100%",
        "text-align": "left",
        background: "none",
        border: "0",
        cursor: "pointer",
      }}
    >
      <span class="avatar" classList={{ paper: company.kind === "personal" }}>
        <Show
          when={company.kind === "personal"}
          fallback={(company.name || company.slug).slice(0, 2).toUpperCase()}
        >
          <Users aria-hidden="true" />
        </Show>
      </span>
      <span class="lead">
        <strong class="cluster">
          {company.name || `@${company.slug}`}
          <Show when={company.kind === "personal"}>
            <Chip>personal org</Chip>
          </Show>
        </strong>
        <small>@{company.slug}</small>
      </span>
      <span class="trail">
        <RoleChip role={company.role || "member"} />
        <ChevronRight class="chev" aria-hidden="true" />
      </span>
    </button>
  );
  return (
    <div class="page">
      <PageHeader
        kicker="Company administration"
        title="Organizations"
        description="Membership, access, Spaces and apps for every team you belong to. Changes take effect everywhere in Ditto."
        actions={
          <Pill tone="dark" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> New organization
          </Pill>
        }
      />
      <InvitationsInbox />
      <JoinableOrgs />
      <IncomingTransfers />
      <Show when={companies.isReady()} fallback={<LoadingRows />}>
        <Show
          when={!companies.error() || list().length > 0}
          fallback={
            <ErrorState
              message={
                companies.error() instanceof Error
                  ? (companies.error() as Error).message
                  : "Unable to load organizations"
              }
              onRetry={() => void companies.refetch()}
            />
          }
        >
          <Show
            when={list().length > 0}
            fallback={
              <EmptyState
                icon={<Building2 aria-hidden="true" />}
                title="No organizations yet"
                description="Your personal space keeps working on its own. Create an organization to bring people in, share Spaces by role and publish apps as a team."
                action={
                  <Pill tone="dark" onClick={() => setCreating(true)}>
                    <Plus aria-hidden="true" /> Create your first organization
                  </Pill>
                }
              />
            }
          >
            <Show when={managed().length > 0}>
              <section class="section">
                <div class="section-head">
                  <h2>
                    <span class="section-num">01</span>You manage
                  </h2>
                </div>
                <div class="rows">
                  <For each={managed()}>{card}</For>
                </div>
              </section>
            </Show>
            <Show when={member().length > 0}>
              <section class="section">
                <div class="section-head">
                  <h2>
                    <span class="section-num">02</span>You belong to
                  </h2>
                </div>
                <div class="rows">
                  <For each={member()}>{card}</For>
                </div>
              </section>
            </Show>
          </Show>
        </Show>
      </Show>
      <CreateOrgDialog
        open={creating()}
        onClose={() => setCreating(false)}
        onCreated={(company) => {
          setCreating(false);
          open(company.id);
        }}
      />
    </div>
  );
}
