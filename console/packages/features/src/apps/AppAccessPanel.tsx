import { createMutation } from "@tanstack/solid-query";
import { Building2, ShieldCheck, Trash2, TriangleAlert, Users } from "lucide-solid";
import { createEffect, createSignal, For, on, Show } from "solid-js";
import {
  appAPI,
  type AppClientType,
  type AppResponse,
  type AppShare,
  type AppVisibility,
  queryKeys,
} from "@heyditto/api-client";
import { APIError, createQuery, createRetainedQuery } from "@heyditto/console-core";
import {
  Chip,
  confirm,
  errorMessage,
  Field,
  IconButton,
  Input,
  LoadingRows,
  Notice,
  Pill,
  Segmented,
  Switch,
  toast,
} from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";

const VISIBILITY_OPTIONS: ReadonlyArray<{ value: AppVisibility; label: string }> = [
  { value: "internal", label: "Internal" },
  { value: "shared", label: "Shared" },
  { value: "public", label: "Public" },
];

const CLIENT_TYPE_OPTIONS: ReadonlyArray<{ value: AppClientType; label: string }> = [
  { value: "server", label: "Server" },
  { value: "public", label: "Browser or native" },
];

const VISIBILITY_RANK: Record<AppVisibility, number> = { internal: 0, shared: 1, public: 2 };

/** The 409 a share outside the owning organization gets until it is acknowledged. */
export const EXTERNAL_SHARE_CODE = "app_share_external_unacknowledged";

function visibilityHint(visibility: AppVisibility, org: string) {
  switch (visibility) {
    case "internal":
      return `Only members of ${org} can sign in.`;
    case "shared":
      return `Members of ${org}, plus the people and organizations you share it with.`;
    case "public":
      return "Anyone with a Ditto account can sign in.";
  }
}

function shareLabel(share: AppShare) {
  if (share.subjectType === "company") return share.companyName || "Organization";
  return share.email || share.subjectId;
}

/**
 * Who may Sign in with Ditto to an app, and how the app authenticates.
 * Narrowing the audience or removing a share signs out the people it no
 * longer covers, so both ask first.
 */
export function AppAccessPanel(props: {
  app: AppResponse;
  companyName: string;
  canManage: boolean;
  onSaved: () => void;
}) {
  const invalidate = useInvalidate();
  const org = () => props.companyName || "this organization";
  const access = () =>
    props.app.access ?? {
      visibility: "public" as const,
      clientType: "server" as const,
      trusted: false,
    };
  const shares = createQuery(() => ({
    queryKey: queryKeys.appShares(props.app.appID),
    queryFn: () => appAPI.shares(props.app.appID),
  }));
  const settled = createRetainedQuery({ query: shares, scope: () => props.app.appID });
  const refresh = () => {
    props.onSaved();
    void invalidate(queryKeys.appShares(props.app.appID));
  };

  const update = createMutation(() => ({
    mutationFn: (updates: {
      visibility?: AppVisibility;
      clientType?: AppClientType;
      trusted?: boolean;
    }) => appAPI.update(props.app.appID, updates),
    onSuccess: () => {
      toast.success("Saved");
      refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  const changeVisibility = (next: AppVisibility) => {
    const current = access().visibility;
    if (next === current) return;
    if (next === "public") {
      confirm({
        title: `Make ${props.app.name || "this app"} public?`,
        confirmLabel: "Make public",
        body: (
          <p>
            Anyone with a Ditto account will be able to sign in, not only {org()}. Your shares are
            kept and apply again if you make it shared later.
          </p>
        ),
        onConfirm: () => update.mutateAsync({ visibility: next }),
      });
      return;
    }
    if (VISIBILITY_RANK[next] < VISIBILITY_RANK[current]) {
      confirm({
        title: `Make ${props.app.name || "this app"} ${next}?`,
        danger: true,
        confirmLabel: `Make ${next}`,
        body: (
          <p>
            {visibilityHint(next, org())} Anyone else who signed in is signed out now and cannot
            sign in again.
          </p>
        ),
        onConfirm: () => update.mutateAsync({ visibility: next }),
      });
      return;
    }
    update.mutate({ visibility: next });
  };

  const changeClientType = (next: AppClientType) => {
    if (next === access().clientType) return;
    confirm({
      title:
        next === "public" ? "Switch to a browser or native client?" : "Switch to a server client?",
      confirmLabel: "Switch",
      body:
        next === "public" ? (
          <p>
            Your app will authenticate with PKCE alone and must stop sending the app secret to the
            token endpoint, or sign-in fails. Use this for single-page and mobile apps that cannot
            keep a secret.
          </p>
        ) : (
          <p>
            Your server must send the app secret with every token request from now on. Sign-ins that
            only use PKCE will fail.
          </p>
        ),
      onConfirm: () => update.mutateAsync({ clientType: next }),
    });
  };

  // ----- sharing -----
  const [target, setTarget] = createSignal("");
  createEffect(
    on(
      () => props.app.appID,
      () => setTarget(""),
      { defer: true },
    ),
  );
  const shareInput = () => {
    const value = target().trim();
    return value.includes("@") && !value.startsWith("@")
      ? { email: value }
      : { companySlug: value.replace(/^@/, "") };
  };
  // The recipient is captured when Share is pressed, so a 409 confirmation and
  // its retry always name the person that was submitted, not whatever the input
  // holds by the time the answer arrives.
  type ShareRequest = {
    recipient: ReturnType<typeof shareInput>;
    label: string;
    acknowledge: boolean;
  };
  const submitShare = () => {
    if (share.isPending || target().trim().length < 2) return;
    share.mutate({ recipient: shareInput(), label: target().trim(), acknowledge: false });
  };
  const share = createMutation(() => ({
    mutationFn: (request: ShareRequest) =>
      appAPI.share(props.app.appID, request.recipient, request.acknowledge),
    onSuccess: (result, request) => {
      toast.success(
        result.visibility !== access().visibility && result.visibility === "shared"
          ? "Shared. This app is now shared."
          : "Shared",
      );
      // Someone may already be typing the next recipient; only clear the one just shared.
      if (target().trim() === request.label) setTarget("");
      refresh();
    },
    onError: (cause, request) => {
      if (cause instanceof APIError && cause.code === EXTERNAL_SHARE_CODE) {
        const who = request.label;
        confirm({
          title: `Share outside ${org()}?`,
          confirmLabel: "Share externally",
          body: (
            <>
              <p>
                <strong>{who}</strong> is not part of {org()}. They will be able to sign in to{" "}
                {props.app.name || "this app"} with their own Ditto account, and they will always
                see the consent screen first.
              </p>
              <Show when={access().visibility === "internal"}>
                <p class="small muted">This app becomes shared.</p>
              </Show>
            </>
          ),
          onConfirm: () => share.mutateAsync({ ...request, acknowledge: true }),
        });
        return;
      }
      toast.error(errorMessage(cause));
    },
  }));
  const revoke = createMutation(() => ({
    mutationFn: (s: AppShare) => appAPI.revokeShare(props.app.appID, s.subjectType, s.subjectId),
    onSuccess: () => {
      toast.success("Share removed");
      refresh();
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));
  const externals = () => (settled.data()?.shares ?? []).filter((s) => s.external);

  return (
    <div class="stack" style={{ gap: "24px" }}>
      <section class="stack-sm" aria-labelledby="app-access-audience">
        <h3 id="app-access-audience">Who can sign in</h3>
        <Show
          when={props.canManage}
          fallback={<p class="small">{visibilityHint(access().visibility, org())}</p>}
        >
          <Segmented
            label="Who can sign in"
            value={access().visibility}
            options={VISIBILITY_OPTIONS}
            onChange={changeVisibility}
          />
          <p class="tiny muted">{visibilityHint(access().visibility, org())}</p>
        </Show>
      </section>

      <Show when={access().visibility === "shared" && externals().length > 0}>
        <div role="status">
          <Notice
            tone="paper"
            icon={<TriangleAlert aria-hidden="true" />}
            title={`${externals().length === 1 ? "1 share is" : `${externals().length} shares are`} outside ${org()}.`}
          >
            They can sign in with their own Ditto accounts: {externals().map(shareLabel).join(", ")}
            .
          </Notice>
        </div>
      </Show>

      <Show when={access().visibility !== "public"}>
        <section class="stack-sm" aria-labelledby="app-access-shares">
          <h3 id="app-access-shares">Shared with</h3>
          <Show when={props.canManage}>
            <div class="inline-form">
              <Field label="Email or organization handle" class="grow">
                <Input
                  value={target()}
                  placeholder="pat@partner.com or @partner"
                  onInput={(event) => setTarget(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") submitShare();
                  }}
                />
              </Field>
              <Pill
                tone="dark"
                busy={share.isPending}
                disabled={target().trim().length < 2 || share.isPending}
                onClick={submitShare}
                style={{ height: "44px" }}
              >
                <Users aria-hidden="true" /> Share
              </Pill>
            </div>
            <p class="tiny muted">
              {access().visibility === "internal"
                ? "Sharing makes this app shared."
                : "People outside your organization are marked External."}
            </p>
          </Show>
          <Show when={settled.isReady()} fallback={<LoadingRows rows={2} />}>
            <Show
              when={(settled.data()?.shares.length ?? 0) > 0}
              fallback={
                <p class="muted small">Not shared with anyone. Members of {org()} can sign in.</p>
              }
            >
              <Show when={access().visibility === "internal"}>
                <p class="small muted" role="note">
                  This app is internal, so these shares are paused: only members of {org()} can sign
                  in. Make it shared to let them in again.
                </p>
              </Show>
              <div class="rows">
                <For each={settled.data()?.shares}>
                  {(s) => (
                    <div class="row compact">
                      <span class="avatar paper">
                        {s.subjectType === "company" ? <Building2 aria-hidden="true" /> : "@"}
                      </span>
                      <span class="lead">
                        <strong>{shareLabel(s)}</strong>
                        <small>{s.subjectType === "company" ? "Organization" : "Person"}</small>
                      </span>
                      <span class="trail">
                        <Show when={s.external}>
                          <Chip tone="amber" title={`Outside ${org()}`}>
                            External
                          </Chip>
                        </Show>
                        <Show when={props.canManage}>
                          <IconButton
                            label={`Remove share for ${shareLabel(s)}`}
                            size="sm"
                            danger
                            onClick={() =>
                              confirm({
                                title: "Remove this share?",
                                danger: true,
                                confirmLabel: "Remove",
                                body: (
                                  <p>
                                    <strong>{shareLabel(s)}</strong> is signed out of{" "}
                                    {props.app.name || "this app"} now and can no longer sign in
                                    {s.external ? "." : ` unless they are a member of ${org()}.`}
                                  </p>
                                ),
                                onConfirm: () => revoke.mutateAsync(s),
                              })
                            }
                          >
                            <Trash2 aria-hidden="true" />
                          </IconButton>
                        </Show>
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </section>
      </Show>

      <section class="stack-sm" aria-labelledby="app-access-consent">
        <h3 id="app-access-consent">Consent</h3>
        <Switch
          checked={access().trusted}
          label={`Trusted by ${org()}`}
          hint={`Members of ${org()} sign in without the consent screen. External people always see it.`}
          disabled={!props.canManage}
          busy={update.isPending}
          onChange={(on) => update.mutate({ trusted: on })}
        />
        <Show when={access().trusted}>
          <p class="tiny muted cluster">
            <ShieldCheck aria-hidden="true" /> Members skip consent for this app.
          </p>
        </Show>
      </section>

      <section class="stack-sm" aria-labelledby="app-access-client">
        <h3 id="app-access-client">Client type</h3>
        <Show
          when={props.canManage}
          fallback={
            <p class="small">{access().clientType === "server" ? "Server" : "Browser or native"}</p>
          }
        >
          <Segmented
            label="Client type"
            value={access().clientType}
            options={CLIENT_TYPE_OPTIONS}
            onChange={changeClientType}
          />
        </Show>
        <p class="tiny muted">
          {access().clientType === "server"
            ? "Your server keeps the app secret and sends it with every token request."
            : "Your app cannot keep a secret, so it signs in with PKCE alone and never sends one."}
        </p>
      </section>
    </div>
  );
}
