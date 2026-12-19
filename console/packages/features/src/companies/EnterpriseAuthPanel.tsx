import { createMutation } from "@tanstack/solid-query";
import { createSignal, Show } from "solid-js";
import { type Company, companyAPI, queryKeys } from "@heyditto/api-client";
import { createQuery, createRetainedQuery, useAuth } from "@heyditto/console-core";
import {
  CopyButton,
  ErrorState,
  errorMessage,
  Field,
  Input,
  KV,
  LoadingRows,
  Notice,
  Pill,
  Switch,
  toast,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

/**
 * Claude auto-connect (Enterprise Managed Auth, DITTO-2405). An organization
 * owner or admin names the one issuer whose identity assertions Ditto trusts,
 * so members connect Ditto in Claude without the consent screen. The edit is
 * a draft over the saved value: nothing here copies server state in an effect.
 */
export function EnterpriseAuthPanel(props: { company: Company }) {
  const auth = useAuth();
  const invalidate = useInvalidate();
  const id = () => props.company.id;
  const settings = createQuery(() => ({
    queryKey: queryKeys.companyEnterpriseAuth(id()),
    queryFn: () => companyAPI.enterpriseAuth(id()),
  }));
  const retained = createRetainedQuery({
    query: settings,
    scope: () => `${auth.user()?.userID ?? ""}:${id()}`,
  });
  // Drafts belong to the organization they were typed for. When the route
  // reuses this panel for another organization, a draft keyed to the old id
  // reads as no draft, so it can never be shown for or saved into the new one.
  type Draft<T> = { companyId: string; value: T } | null;
  const [issuerEdit, setIssuerEdit] = createSignal<Draft<string>>(null);
  const [enabledEdit, setEnabledEdit] = createSignal<Draft<boolean>>(null);
  const issuerDraft = () => {
    const d = issuerEdit();
    return d && d.companyId === id() ? d.value : null;
  };
  const enabledDraft = () => {
    const d = enabledEdit();
    return d && d.companyId === id() ? d.value : null;
  };
  const setIssuerDraft = (value: string | null) =>
    setIssuerEdit(value === null ? null : { companyId: id(), value });
  const setEnabledDraft = (value: boolean | null) =>
    setEnabledEdit(value === null ? null : { companyId: id(), value });
  const issuer = () => issuerDraft() ?? retained.data()?.trustedIssuer ?? "";
  const enabled = () => enabledDraft() ?? retained.data()?.enabled ?? false;
  const dirty = () =>
    (issuerDraft() !== null && issuerDraft() !== retained.data()?.trustedIssuer) ||
    (enabledDraft() !== null && enabledDraft() !== retained.data()?.enabled);
  // Mirrors the backend: an absolute https URL with a real host and no
  // userinfo, query or fragment. The server re-validates on save.
  const issuerValid = () => {
    const raw = issuer().trim();
    if (!raw.startsWith("https://") || /\s/.test(raw) || raw.length > 512) return false;
    try {
      const u = new URL(raw);
      const labels = u.hostname.split(".");
      return (
        u.protocol === "https:" &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        !raw.includes("#") &&
        !raw.includes("?") &&
        labels.every((l) => l !== "")
      );
    } catch {
      return false;
    }
  };
  const save = createMutation(() => ({
    mutationFn: (input: { companyId: string; enabled: boolean; trustedIssuer: string }) =>
      companyAPI.saveEnterpriseAuth(input.companyId, {
        enabled: input.enabled,
        trustedIssuer: input.trustedIssuer,
      }),
    onSuccess: async (saved, input) => {
      toast.success(
        saved.enabled ? "Claude auto-connect is on" : "Claude auto-connect saved (off)",
      );
      await invalidate(queryKeys.companyEnterpriseAuth(input.companyId));
      // Clear a draft only if it is still exactly what this save sent: the
      // fields stay editable while the save is in flight, and a newer edit
      // (or one for another organization) must survive the response.
      const issuerNow = issuerEdit();
      if (
        issuerNow?.companyId === input.companyId &&
        issuerNow.value.trim() === input.trustedIssuer
      )
        setIssuerEdit(null);
      const enabledNow = enabledEdit();
      if (enabledNow?.companyId === input.companyId && enabledNow.value === input.enabled)
        setEnabledEdit(null);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const isTeam = () => props.company.kind === "company";
  return (
    <Show
      when={isTeam()}
      fallback={
        <Notice title="Team organizations only">
          Claude auto-connect signs in members of a team organization. Upgrade this workspace to a
          team organization to set it up.
        </Notice>
      }
    >
      <Show
        when={retained.isReady()}
        fallback={
          <Show when={retained.error()} fallback={<LoadingRows rows={3} />}>
            <ErrorState
              title="Couldn't load Claude auto-connect"
              message={errorMessage(retained.error())}
              onRetry={() => void settings.refetch()}
            />
          </Show>
        }
      >
        <div class="stack">
          <Notice title="What members get">
            Claude signs members in with an identity assertion instead of the Ditto consent screen.
            A session reaches only this organization's main Space, with the memory tools; Viewers
            are read-only. A member is matched by the email they verified in Ditto, so a member who
            has not verified their email cannot auto-connect. Turning this off ends every
            auto-connected session on its next request.
          </Notice>
          <div class="panel">
            <div class="panel-body stack">
              <Switch
                label="Auto-connect members from Claude"
                hint="Requires a trusted issuer. Owners and admins only."
                checked={enabled()}
                busy={save.isPending}
                onChange={(next) => setEnabledDraft(next)}
              />
              <Field
                label="Trusted issuer URL"
                hint="Copy the Issuer URL from Claude's managed authorization setup for Ditto (Claude-issued), or your identity provider's issuer. It must start with https:// and is compared exactly, trailing slash included."
              >
                <Input
                  mono
                  type="url"
                  spellcheck={false}
                  autocomplete="off"
                  placeholder="https://identity.anthropic.com/issuers/…"
                  value={issuer()}
                  onInput={(event) => setIssuerDraft(event.currentTarget.value)}
                />
              </Field>
              <Show when={issuer().trim() !== "" && !issuerValid()}>
                <small class="muted">
                  The issuer must be an https:// URL with no spaces, query or fragment.
                </small>
              </Show>
              <div>
                <Pill
                  tone="dark"
                  busy={save.isPending}
                  disabled={!dirty() || !issuerValid() || save.isPending}
                  onClick={() =>
                    save.mutate({
                      companyId: id(),
                      enabled: enabled(),
                      trustedIssuer: issuer().trim(),
                    })
                  }
                >
                  Save
                </Pill>
              </div>
            </div>
          </div>
          <Show when={retained.data()}>
            {(s) => (
              <div class="panel">
                <div class="panel-body">
                  <KV
                    items={[
                      {
                        k: "Tenant ID (optional)",
                        v: (
                          <span>
                            {s().tenantId}{" "}
                            <CopyButton value={s().tenantId} label="Copy tenant ID" size="sm" />
                          </span>
                        ),
                        mono: true,
                      },
                      {
                        k: "MCP server URL",
                        v: (
                          <span>
                            {s().mcpServerUrl}{" "}
                            <CopyButton
                              value={s().mcpServerUrl}
                              label="Copy MCP server URL"
                              size="sm"
                            />
                          </span>
                        ),
                        mono: true,
                      },
                      {
                        k: "Client ID (identity provider)",
                        v: <span>{s().clientIds.join(", ")}</span>,
                        mono: true,
                      },
                      {
                        k: "Authorization server",
                        v: <span>{s().authorizationServer}</span>,
                        mono: true,
                      },
                      {
                        k: "Issuer kind",
                        v: (
                          <span>
                            {s().issuerKind === "claude"
                              ? "Claude-issued"
                              : s().issuerKind === "idp"
                                ? "Identity provider"
                                : "Not set"}
                          </span>
                        ),
                      },
                    ]}
                  />
                  <p class="muted">
                    Enter the tenant ID in Claude only if several of your organizations trust the
                    same issuer.{" "}
                    <a href={s().setupDocsUrl} target="_blank" rel="noreferrer">
                      Setup guide
                    </a>
                  </p>
                </div>
              </div>
            )}
          </Show>
        </div>
      </Show>
    </Show>
  );
}
