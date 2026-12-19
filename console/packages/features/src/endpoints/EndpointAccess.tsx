import { createMutation } from "@tanstack/solid-query";
import { ShieldCheck, Trash2, UserPlus } from "lucide-solid";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  accessLevelLabel,
  accessLevelShortLabel,
  audienceLabel,
  type EndpointAccessLevel,
  ENDPOINT_ACCESS_LEVELS,
  inferenceAPI,
  type InferenceEndpoint,
  queryKeys,
} from "@heyditto/api-client";
import { createQuery, createRetainedQuery, formatDate } from "@heyditto/console-core";
import {
  Avatar,
  Chip,
  confirm,
  errorMessage,
  Field,
  IconButton,
  LoadingRows,
  Notice,
  Pill,
  RoleChip,
  Section,
  Select,
  toast,
  KeyedFor,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";
import { PersonPicker, type PickedPerson } from "../people/PersonPicker";

const USE_OPTIONS = [
  { value: "members", label: audienceLabel("members", "use") },
  { value: "selected", label: audienceLabel("selected") },
];
const MINT_OPTIONS = [
  { value: "members", label: audienceLabel("members", "mint") },
  { value: "selected", label: audienceLabel("selected") },
];
const MANAGE_OPTIONS = [
  { value: "managers", label: audienceLabel("managers") },
  { value: "selected", label: audienceLabel("selected") },
];
const LEVEL_OPTIONS = ENDPOINT_ACCESS_LEVELS.map((level) => ({
  value: level,
  label: accessLevelLabel(level),
}));
/** The same levels, short enough for the trailing control of a person's row. */
const LEVEL_OPTIONS_SHORT = ENDPOINT_ACCESS_LEVELS.map((level) => ({
  value: level,
  label: accessLevelShortLabel(level),
}));

/**
 * Access controls for one org-owned endpoint: three audiences (use, mint keys,
 * manage) and the people named on the endpoint when an audience is narrowed to
 * "chosen people". Read-only for anyone who cannot manage the endpoint —
 * knowing who has access is not privileged, changing it is.
 */
export function EndpointAccess(props: {
  endpoint: InferenceEndpoint;
  companyName?: string;
  /** The caller's org-level role gate; the endpoint's own policy can widen it. */
  canManage: boolean;
}) {
  const invalidate = useInvalidate();
  const query = createQuery(() => ({
    queryKey: queryKeys.endpointAccess(props.endpoint.id),
    queryFn: () => inferenceAPI.access(props.endpoint.id),
  }));
  // Retained so a background refetch or a query reset does not unmount the
  // controls under someone mid-edit: the picker's draft, focus and the page's
  // scroll position all survive (docs/ui-stability.md).
  const access = createRetainedQuery({ query, scope: () => props.endpoint.id });
  const [target, setTarget] = createSignal("");
  const [picked, setPicked] = createSignal<PickedPerson | null>(null);
  const [level, setLevel] = createSignal<EndpointAccessLevel>("mint");

  const policy = () => access.data()?.policy ?? props.endpoint.accessPolicy;
  const members = () => access.data()?.members ?? [];
  const canManage = () => access.data()?.canManage ?? props.canManage;
  const named = createMemo(() => members().map((m) => m.memberUid));
  const refresh = () =>
    invalidate(
      queryKeys.endpointAccess(props.endpoint.id),
      queryKeys.endpoints(props.endpoint.companyId),
      queryKeys.endpoints(""),
    );

  const setPolicy = createMutation(() => ({
    mutationFn: (input: { useKeys?: string; mintKeys?: string; manage?: string }) =>
      inferenceAPI.setAccessPolicy(props.endpoint.id, input),
    onSuccess: () => {
      toast.success("Access updated");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const grant = createMutation(() => ({
    mutationFn: () => {
      const person = picked();
      const typed = target().trim();
      if (!person?.uid && !/^(@[^@\s]+|[^@\s]+@[^@\s]+)$/.test(typed))
        throw new Error("Choose a person or enter an email or @handle.");
      return inferenceAPI.grantAccess(props.endpoint.id, {
        uid: person?.uid,
        handle: person ? undefined : typed.startsWith("@") ? typed.slice(1) : undefined,
        email: person
          ? undefined
          : typed.includes("@") && !typed.startsWith("@")
            ? typed
            : undefined,
        access: level(),
      });
    },
    onSuccess: () => {
      setTarget("");
      setPicked(null);
      toast.success("Access granted");
      void refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const changeLevel = createMutation(() => ({
    mutationFn: (input: { uid: string; access: EndpointAccessLevel }) =>
      inferenceAPI.grantAccess(props.endpoint.id, { uid: input.uid, access: input.access }),
    onSuccess: () => void refresh(),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const revoke = createMutation(() => ({
    mutationFn: (memberUid: string) => inferenceAPI.revokeAccess(props.endpoint.id, memberUid),
    onSuccess: () => void refresh(),
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  /** True while an audience is narrowed and nobody is named for it yet. */
  const selectedSomewhere = () =>
    policy()?.useKeys === "selected" ||
    policy()?.mintKeys === "selected" ||
    policy()?.manage === "selected";
  /** Only "use" decides whether the rest of the organization sees the endpoint. */
  const useNarrowed = () => policy()?.useKeys === "selected";

  return (
    <Section
      title="Who can use this endpoint"
      description={`Managers of ${props.companyName || "the organization"} always have full access. Narrow an audience to "chosen people" to hand it to named members instead.`}
    >
      <Show when={access.isReady()} fallback={<LoadingRows rows={3} />}>
        <Show
          when={policy()}
          fallback={
            <Notice tone="paper" title="Personal endpoint">
              Access controls apply to endpoints owned by an organization. Move this endpoint into
              one to share it with named people.
            </Notice>
          }
        >
          {(current) => (
            <>
              <div class="grid-3">
                <Field
                  label="Can use it"
                  hint="Who sees the endpoint and can spend through a key on it."
                >
                  <Select
                    aria-label="Can use it"
                    value={String(current().useKeys)}
                    disabled={!canManage() || setPolicy.isPending}
                    options={USE_OPTIONS}
                    onChange={(event) => setPolicy.mutate({ useKeys: event.currentTarget.value })}
                  />
                </Field>
                <Field label="Can mint keys" hint="Minting also needs a spending allowance.">
                  <Select
                    aria-label="Can mint keys"
                    value={String(current().mintKeys)}
                    disabled={!canManage() || setPolicy.isPending}
                    options={MINT_OPTIONS}
                    onChange={(event) => setPolicy.mutate({ mintKeys: event.currentTarget.value })}
                  />
                </Field>
                <Field label="Can manage it" hint="Editing, moving, deleting and this tab.">
                  <Select
                    aria-label="Can manage it"
                    value={String(current().manage)}
                    disabled={!canManage() || setPolicy.isPending}
                    options={MANAGE_OPTIONS}
                    onChange={(event) => setPolicy.mutate({ manage: event.currentTarget.value })}
                  />
                </Field>
              </div>
              <Show when={!canManage()}>
                <Notice tone="paper" title="Read-only">
                  You can see who has access to this endpoint. An owner, an admin, or anyone with
                  manage access on the endpoint can change it.
                </Notice>
              </Show>
              <Show when={canManage()}>
                <div class="cluster" style={{ gap: "12px", "align-items": "flex-end" }}>
                  <Field label="Email or @handle" class="grow">
                    <PersonPicker
                      label="Email or @handle"
                      value={target()}
                      onInput={setTarget}
                      onPick={setPicked}
                      companyId={props.endpoint.companyId}
                      companyName={props.companyName}
                      placeholder="alex@acme.com or @alex"
                      excludeUids={named()}
                    />
                  </Field>
                  <Field label="Access" class="narrow">
                    <Select
                      aria-label="Access for a new person"
                      value={level()}
                      options={LEVEL_OPTIONS}
                      onChange={(event) =>
                        setLevel(event.currentTarget.value as EndpointAccessLevel)
                      }
                    />
                  </Field>
                  <Pill
                    tone="dark"
                    busy={grant.isPending}
                    disabled={target().trim().length < 2}
                    onClick={() => grant.mutate()}
                    style={{ height: "44px" }}
                  >
                    <UserPlus aria-hidden="true" /> Grant access
                  </Pill>
                </div>
              </Show>
              <Show
                when={members().length > 0}
                fallback={
                  <p class="muted small">
                    <Show
                      when={selectedSomewhere()}
                      fallback="Nobody is named yet — every member of the organization has access."
                    >
                      <Show
                        when={useNarrowed()}
                        fallback="Nobody is named yet, so the narrowed audiences are limited to owners and admins."
                      >
                        Nobody is named yet, so this endpoint is limited to owners and admins.
                      </Show>
                    </Show>
                  </p>
                }
              >
                <div class="rows">
                  <KeyedFor each={members()} by={(member) => member.memberUid}>
                    {(member) => (
                      <div class="row compact">
                        <Avatar name={member().name || member().handle || member().email} />
                        <span class="lead">
                          <strong>
                            {member().name ||
                              (member().handle ? `@${member().handle}` : member().memberUid)}
                          </strong>
                          <small>
                            {member().email}
                            {member().createdAt ? ` · added ${formatDate(member().createdAt)}` : ""}
                          </small>
                        </span>
                        <span class="trail">
                          <Show
                            when={member().role}
                            fallback={
                              <Chip
                                tone="amber"
                                title="No longer an active member of this organization, so the grant does nothing"
                              >
                                left the org
                              </Chip>
                            }
                          >
                            <RoleChip role={member().role} />
                          </Show>
                          <Show
                            when={canManage()}
                            fallback={
                              <Chip tone="paper">{accessLevelShortLabel(member().access)}</Chip>
                            }
                          >
                            <Select
                              value={member().access}
                              options={LEVEL_OPTIONS_SHORT}
                              style={{ width: "140px" }}
                              aria-label={`Access for ${member().email || member().memberUid}`}
                              disabled={changeLevel.isPending}
                              onChange={(event) =>
                                changeLevel.mutate({
                                  uid: member().memberUid,
                                  access: event.currentTarget.value as EndpointAccessLevel,
                                })
                              }
                            />
                            <IconButton
                              label={`Remove ${member().email || member().memberUid}`}
                              size="sm"
                              danger
                              onClick={() =>
                                confirm({
                                  title: "Remove access?",
                                  danger: true,
                                  confirmLabel: "Remove",
                                  body: (
                                    <p>
                                      <strong>
                                        {member().name || member().email || member().memberUid}
                                      </strong>{" "}
                                      loses {member().access} access. Keys they already minted stop
                                      working on their next call.
                                    </p>
                                  ),
                                  onConfirm: () => revoke.mutateAsync(member().memberUid),
                                })
                              }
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
              <p class="tiny muted">
                <ShieldCheck aria-hidden="true" /> Removing someone, or narrowing an audience, takes
                effect on their next request — live keys stop working, they are not left to expire.
              </p>
            </>
          )}
        </Show>
      </Show>
    </Section>
  );
}
