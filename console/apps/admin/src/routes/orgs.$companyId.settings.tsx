import {
  createQuery,
  createRetainedQuery,
  siblingConsoleURL,
  useAuth,
} from "@heyditto/console-core";
import { createMutation } from "@tanstack/solid-query";
import { createFileRoute } from "@tanstack/solid-router";
import { GitMerge, Trash2 } from "lucide-solid";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { companyAPI, queryKeys } from "@heyditto/api-client";
import { useWorkspace } from "@heyditto/console-core";
import { useInvalidate, useNavigateTo } from "@heyditto/console-features";
import {
  confirm,
  errorMessage,
  Field,
  Input,
  KV,
  Notice,
  Pill,
  Section,
  Select,
  Textarea,
  toast,
} from "@heyditto/console-ui";
import { useOrg } from "./orgs.$companyId";

export const Route = createFileRoute("/orgs/$companyId/settings")({ component: SettingsPage });

/** How long a held tool call waits for a decision. Never is the default. */
const APPROVAL_EXPIRY_PRESETS = [
  { value: "0", label: "Never — wait until someone decides" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "240", label: "4 hours" },
  { value: "1440", label: "1 day" },
  { value: "10080", label: "7 days" },
];

/** The Developer console that owns inference keys and credits; localhost dev serves it on 3200. */

function SettingsPage() {
  const org = useOrg();
  const auth = useAuth();
  const invalidate = useInvalidate();
  const navigate = useNavigateTo();
  const workspace = useWorkspace();
  const [name, setName] = createSignal("");
  const [slug, setSlug] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [nameDirty, setNameDirty] = createSignal(false);
  const [slugDirty, setSlugDirty] = createSignal(false);
  const [descriptionDirty, setDescriptionDirty] = createSignal(false);
  const [approvalExpiry, setApprovalExpiry] = createSignal("0");
  const [approvalExpiryDirty, setApprovalExpiryDirty] = createSignal(false);
  let draftCompanyId = "";
  createEffect(() => {
    const c = org.company();
    if (!c) return;
    if (draftCompanyId !== c.id) {
      draftCompanyId = c.id;
      setNameDirty(false);
      setSlugDirty(false);
      setDescriptionDirty(false);
      setApprovalExpiryDirty(false);
      setName(c.name);
      setSlug(c.slug);
      setDescription(c.description);
      setApprovalExpiry(String(c.toolApprovalExpiryMinutes));
      return;
    }
    if (!nameDirty()) setName(c.name);
    if (!slugDirty()) setSlug(c.slug);
    if (!descriptionDirty()) setDescription(c.description);
    if (!approvalExpiryDirty()) setApprovalExpiry(String(c.toolApprovalExpiryMinutes));
  });
  // A value set through the API that is not a preset still has to show as itself.
  const approvalExpiryOptions = createMemo(() => {
    const current = String(org.company()?.toolApprovalExpiryMinutes ?? 0);
    return APPROVAL_EXPIRY_PRESETS.some((o) => o.value === current)
      ? APPROVAL_EXPIRY_PRESETS
      : [...APPROVAL_EXPIRY_PRESETS, { value: current, label: `${current} minutes` }];
  });
  const lifecycle = createQuery(() => ({
    queryKey: queryKeys.companyLifecycle(org.companyId()),
    queryFn: () => companyAPI.lifecycle(org.companyId()),
    enabled: org.isOwner(),
  }));
  const retainedLifecycle = createRetainedQuery({
    query: lifecycle,
    scope: () => `${auth.user()?.userID ?? ""}:${org.companyId()}`,
  });
  const save = createMutation(() => ({
    mutationFn: async () => {
      const c = org.company();
      if (!c) return;
      const nextSlug = slug().trim().replace(/^@/, "").trim();
      if (slugDirty() && !nextSlug) throw new Error("Enter an organization handle.");
      const expiry = Number(approvalExpiry());
      if (
        name().trim() !== c.name ||
        description().trim() !== c.description ||
        expiry !== c.toolApprovalExpiryMinutes
      ) {
        // Only what changed, so saving one field cannot overwrite another
        // manager's newer edit to a field this form never touched.
        await companyAPI.update(c.id, {
          ...(name().trim() !== c.name ? { name: name().trim() } : {}),
          ...(description().trim() !== c.description ? { description: description().trim() } : {}),
          ...(expiry !== c.toolApprovalExpiryMinutes ? { toolApprovalExpiryMinutes: expiry } : {}),
        });
      }
      if (nextSlug && nextSlug !== c.slug) await companyAPI.updateSlug(c.id, nextSlug);
    },
    onSuccess: async () => {
      toast.success("Organization saved");
      await invalidate(queryKeys.companies, queryKeys.company(org.companyId()));
      setNameDirty(false);
      setSlugDirty(false);
      setDescriptionDirty(false);
      setApprovalExpiryDirty(false);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const mergeTargets = createMemo(() =>
    org
      .companies()
      .filter((c) => c.id !== org.companyId() && c.role === "owner" && c.kind === "company"),
  );
  const [mergeTarget, setMergeTarget] = createSignal("");
  const merge = createMutation(() => ({
    mutationFn: () => companyAPI.merge(org.companyId(), mergeTarget()),
    onSuccess: async (result) => {
      await invalidate(queryKeys.companies, queryKeys.entitlements);
      toast.success(`Merged into ${result.target.name || `@${result.target.slug}`}`);
      workspace.select({ kind: "company", companyId: result.target.id });
      navigate(`/orgs/${result.target.id}`);
    },
  }));
  const remove = createMutation(() => ({
    mutationFn: () => companyAPI.remove(org.companyId()),
    onSuccess: async () => {
      await invalidate(queryKeys.companies, queryKeys.entitlements);
      toast.success("Organization deleted");
      workspace.select({ kind: "personal" });
      navigate("/");
    },
  }));
  const summary = retainedLifecycle.data;
  return (
    <Show when={org.company()}>
      {(company) => (
        <>
          <Section
            number="01"
            title="Profile"
            description="The name people see and the @handle Spaces and shares resolve to."
          >
            <div class="panel">
              <div class="panel-body">
                <div class="grid-2">
                  <Field label="Name">
                    <Input
                      value={name()}
                      disabled={!org.canManage()}
                      onInput={(event) => {
                        setNameDirty(true);
                        setName(event.currentTarget.value);
                      }}
                    />
                  </Field>
                  <Field label="Handle" hint="Lowercase letters, digits and dashes. Must be free.">
                    <Input
                      mono
                      value={slug()}
                      disabled={!org.canManage()}
                      onInput={(event) => {
                        setSlugDirty(true);
                        setSlug(event.currentTarget.value);
                      }}
                    />
                  </Field>
                  <Field label="Description" class="span-2">
                    <Textarea
                      rows={2}
                      value={description()}
                      disabled={!org.canManage()}
                      onInput={(event) => {
                        setDescriptionDirty(true);
                        setDescription(event.currentTarget.value);
                      }}
                    />
                  </Field>
                  <Field
                    label="Tool approvals expire"
                    hint="How long a held tool call on this organization's endpoints waits for someone to approve it. An expired call has to be asked for again."
                  >
                    <Select
                      value={approvalExpiry()}
                      disabled={!org.canManage()}
                      onChange={(event) => {
                        setApprovalExpiryDirty(true);
                        setApprovalExpiry(event.currentTarget.value);
                      }}
                      options={approvalExpiryOptions()}
                    />
                  </Field>
                </div>
                <Notice title="Billing and inference for this organization">
                  Credits, member allowances, usage and provider keys for{" "}
                  {company().name || `@${company().slug}`} are under{" "}
                  <a
                    class="text-link"
                    href={`/orgs/${company().id}/billing`}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey) return;
                      event.preventDefault();
                      navigate(`/orgs/${company().id}/billing`);
                    }}
                  >
                    Billing
                  </a>
                  . Endpoints themselves are configured in the Developer console:{" "}
                  <a
                    class="text-link"
                    href={siblingConsoleURL("developer", `/endpoints?company=${company().id}`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    endpoints
                  </a>
                  .
                </Notice>
                <KV
                  items={[
                    { k: "Organization id", v: company().id, mono: true },
                    {
                      k: "Kind",
                      v:
                        company().kind === "personal"
                          ? "Personal organization"
                          : "Team organization",
                    },
                    { k: "Main space", v: company().mainKgID || "not provisioned", mono: true },
                  ]}
                />
              </div>
              <Show when={org.canManage()}>
                <div class="panel-foot">
                  <Pill tone="dark" size="sm" busy={save.isPending} onClick={() => save.mutate()}>
                    Save changes
                  </Pill>
                </div>
              </Show>
            </div>
          </Section>
          <Show when={org.isOwner() && company().kind === "company"}>
            <Section
              number="02"
              title="Danger zone"
              description="Irreversible operations reserved for owners."
            >
              <div class="grid-2">
                <div class="panel">
                  <div class="panel-head">
                    <h3>Merge into another organization</h3>
                  </div>
                  <div class="panel-body">
                    <p class="small muted">
                      Members, domains, apps, Spaces, admin keys and grants move atomically into a
                      team organization you own; this one is then deleted. The target keeps its
                      identity and main space.
                    </p>
                    <Show
                      when={mergeTargets().length > 0}
                      fallback={
                        <Notice title="No merge target">
                          You need to own another team organization to merge into.
                        </Notice>
                      }
                    >
                      <Field label="Target organization">
                        <Select
                          value={mergeTarget()}
                          placeholder="Choose…"
                          onChange={(event) => setMergeTarget(event.currentTarget.value)}
                          options={mergeTargets().map((c) => ({
                            value: c.id,
                            label: `${c.name || c.slug} (@${c.slug})`,
                          }))}
                        />
                      </Field>
                    </Show>
                  </div>
                  <div class="panel-foot">
                    <Pill
                      size="sm"
                      tone="danger"
                      disabled={!mergeTarget()}
                      onClick={() => {
                        const target = mergeTargets().find((c) => c.id === mergeTarget());
                        if (!target) return;
                        confirm({
                          title: `Merge @${company().slug} into @${target.slug}?`,
                          danger: true,
                          confirmLabel: "Merge organizations",
                          typeToConfirm: `merge @${company().slug} into @${target.slug}`,
                          body: (
                            <>
                              <p>
                                Everything below moves to {target.name || `@${target.slug}`}, then @
                                {company().slug} is deleted.
                              </p>
                              <Show when={summary()}>
                                <p class="mono tiny">
                                  {summary()?.members} members · {summary()?.graphs} Spaces ·{" "}
                                  {summary()?.apps} apps · {summary()?.keys} keys ·{" "}
                                  {summary()?.domains} domains
                                </p>
                              </Show>
                            </>
                          ),
                          onConfirm: () => merge.mutateAsync(),
                        });
                      }}
                    >
                      <GitMerge aria-hidden="true" /> Merge
                    </Pill>
                  </div>
                </div>
                <div class="panel">
                  <div class="panel-head">
                    <h3>Delete organization</h3>
                  </div>
                  <div class="panel-body">
                    <p class="small muted">
                      Removes the organization, its memberships, domains, apps, keys and grants.
                      Personal memories of members are untouched.
                    </p>
                    <Show when={summary()}>
                      <p class="mono tiny muted">
                        {summary()?.members} members · {summary()?.graphs} Spaces ·{" "}
                        {summary()?.apps} apps · {summary()?.keys} keys · {summary()?.domains}{" "}
                        domains
                      </p>
                    </Show>
                  </div>
                  <div class="panel-foot">
                    <Pill
                      size="sm"
                      tone="danger"
                      onClick={() =>
                        confirm({
                          title: `Delete ${company().name || `@${company().slug}`}?`,
                          danger: true,
                          confirmLabel: "Delete organization",
                          typeToConfirm: `@${company().slug}`,
                          body: (
                            <p>
                              This cannot be undone. Members lose access to every space, app and key
                              this organization owns.
                            </p>
                          ),
                          onConfirm: () => remove.mutateAsync(),
                        })
                      }
                    >
                      <Trash2 aria-hidden="true" /> Delete
                    </Pill>
                  </div>
                </div>
              </div>
            </Section>
          </Show>
        </>
      )}
    </Show>
  );
}
