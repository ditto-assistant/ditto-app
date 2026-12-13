import { createMutation } from "@tanstack/solid-query";
import { Show } from "solid-js";
import { type InferenceEndpoint, inferenceAPI, queryKeys } from "@heyditto/api-client";
import { formatDate } from "@heyditto/console-core";
import { confirm, errorMessage, Field, Input, Select, toast } from "@heyditto/console-ui";
import {
  ReattributeUsageButton,
  useServiceAccounts,
} from "../../service-accounts/ServiceAccountsPanel";
import { useInvalidate } from "../../hooks";
import { clearEndpointDrafts } from "../pendingDrafts";
import type { SettingsPanelContext } from "./EndpointSettings";

/**
 * Archiving an endpoint, as an action the header's ⋯ menu calls.
 *
 * The call is still DELETE, but the backend archives: the endpoint stops
 * serving and its keys stop authenticating, while threads, traces, usage and
 * keys are kept and the endpoint can be restored from Archived on the list.
 * It is reached on purpose from the menu that holds the other rare moves
 * (rename, move to another organization), and stays behind a typed
 * confirmation: restoring is possible, but every client using its keys breaks
 * the moment it is archived.
 */
export function useArchiveEndpoint(
  endpoint: () => InferenceEndpoint,
  onArchived: () => void,
  viewerId: () => string | undefined = () => undefined,
) {
  const invalidate = useInvalidate();
  const archive = createMutation(() => ({
    mutationFn: () => inferenceAPI.remove(endpoint().id),
    onSuccess: () => {
      toast.success(`Endpoint ${endpoint().slug} archived`);
      // An unsaved prompt has no editor left to discard it from while the
      // endpoint is archived.
      const viewer = viewerId();
      if (viewer) void clearEndpointDrafts(viewer, endpoint().id);
      // The endpoint keys cover the archived lists beneath them.
      void invalidate(
        queryKeys.endpoints(""),
        queryKeys.endpoints(endpoint().companyId),
        queryKeys.entitlements,
      );
      onArchived();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  return () =>
    confirm({
      title: `Archive ${endpoint().slug}?`,
      danger: true,
      confirmLabel: "Archive endpoint",
      typeToConfirm: endpoint().slug,
      body: (
        <>
          <p>
            It stops serving right away. Keys stop working while archived and work again if you
            restore it.
          </p>
          <p>
            Threads, traces, usage and keys are kept. You can restore it from Archived on the
            endpoints list.
          </p>
        </>
      ),
      onConfirm: () => archive.mutateAsync(),
    });
}

/**
 * What this endpoint is called and which organization owns it — opened from
 * the header's ⋯ menu as Rename or Move. Both are rare and both change how
 * the endpoint is listed everywhere else, so they sit together, out of the
 * sections someone opens to change behavior.
 */
export function SettingsIdentity(props: { context: SettingsPanelContext }) {
  const e = () => props.context.endpoint();
  const draft = props.context.draft;
  const disabled = props.context.disabled;
  const [name, setName] = draft.bind("name");
  const [companyId, setCompanyId] = draft.bind("companyId");
  return (
    <div class="stack">
      <Field label="Display name">
        <Input
          value={name()}
          disabled={disabled()}
          onInput={(event) => setName(event.currentTarget.value)}
          data-testid="endpoint-name"
        />
      </Field>
      <Field
        label="Organization"
        hint="File this endpoint under an organization you manage, or keep it personal."
      >
        <Select
          value={companyId()}
          disabled={disabled()}
          data-testid="endpoint-organization"
          onChange={(event) => setCompanyId(event.currentTarget.value)}
          options={[
            { value: "", label: "Personal" },
            // The endpoint's own organization is always listed, managed or
            // not: the field must show the owner the header names.
            ...props.context.companies
              .filter(
                (c) =>
                  c.id === e().companyId ||
                  c.role === "owner" ||
                  c.role === "admin" ||
                  c.kind === "personal",
              )
              .map((c) => ({
                value: c.id,
                label: `${c.name || c.slug} (@${c.slug})${
                  c.id === e().companyId && c.role !== "owner" && c.role !== "admin"
                    ? " · you're a member"
                    : ""
                }`,
              })),
          ]}
        />
      </Field>
      <span class="tiny muted mono">
        id {e().id} · created {formatDate(e().createdAt)}
      </span>
    </div>
  );
}

/**
 * Which service account usage is attributed to: a question about who is
 * charged for a request, so it sits with the budget rather than with the name.
 */
export function SettingsAttribution(props: { context: SettingsPanelContext }) {
  const e = () => props.context.endpoint();
  const draft = props.context.draft;
  const disabled = props.context.disabled;
  const [serviceAccountId, setServiceAccountId] = draft.bind("serviceAccountId");
  const serviceAccounts = useServiceAccounts(() => e().companyId);
  return (
    <Field
      label="Default service account"
      hint="Keys minted without their own service account attribute to this one. Leave empty to attribute to each key's minter."
    >
      <Select
        value={serviceAccountId()}
        disabled={disabled() || draft.value("companyId") !== e().companyId}
        data-testid="endpoint-service-account"
        onChange={(event) => setServiceAccountId(event.currentTarget.value)}
        options={[
          { value: "", label: "None · attribute to the key's minter" },
          ...(serviceAccounts.data() ?? [])
            .filter((a) => a.status === "active" || a.id === e().serviceAccountId)
            .map((a) => ({
              value: a.id,
              label: a.status === "active" ? a.name : `${a.name} (disabled)`,
            })),
        ]}
      />
      <Show when={e().serviceAccountId && serviceAccountId() === e().serviceAccountId}>
        <div style={{ "padding-top": "8px" }}>
          <ReattributeUsageButton
            endpoint={e()}
            serviceAccountId={e().serviceAccountId}
            serviceAccountName={e().serviceAccountName || "the service account"}
          />
        </div>
      </Show>
    </Field>
  );
}
