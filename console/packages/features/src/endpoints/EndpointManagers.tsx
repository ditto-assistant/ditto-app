import { createMemo, For, Show } from "solid-js";
import { companyAPI, type InferenceEndpoint, queryKeys } from "@heyditto/api-client";
import { createQuery } from "@heyditto/console-core";
import { Notice } from "@heyditto/console-ui";
import { DIRECTORY_PAGE } from "../people/directory";

/**
 * The people who can change an organization endpoint — its owners and admins
 * — by name, for someone who can't.
 *
 * "Ask an owner or admin" left a member to work out who that was from another
 * page's allowance table. Every read-only explanation on the endpoint names
 * them instead. Personal endpoints have one owner, the viewer's teammate or
 * the viewer, and render nothing.
 */
export function EndpointManagers(props: { endpoint: InferenceEndpoint; prefix?: string }) {
  const members = createQuery(() => ({
    // The whole roster, under its own key: a cached default page from the
    // People list could omit the very owners this is meant to name.
    queryKey: [...queryKeys.companyMembers(props.endpoint.companyId ?? ""), "all"],
    queryFn: () => companyAPI.members(props.endpoint.companyId ?? "", { limit: DIRECTORY_PAGE }),
    enabled: Boolean(props.endpoint.companyId),
    staleTime: 60_000,
  }));
  const managers = createMemo(() =>
    (members.data ?? [])
      .filter((m) => (m.role === "owner" || m.role === "admin") && m.status === "active")
      .sort((a, b) => (a.role === b.role ? 0 : a.role === "owner" ? -1 : 1)),
  );
  return (
    <Show when={props.endpoint.companyId && managers().length > 0}>
      <span data-testid="endpoint-managers">
        {props.prefix ?? "Who can change this:"}{" "}
        <For each={managers()}>
          {(m, index) => (
            <>
              {index() > 0 ? ", " : ""}
              <strong>{m.name || (m.handle ? `@${m.handle}` : m.email)}</strong> ({m.role}
              <Show when={m.email}>
                {" · "}
                <a class="textlink" href={`mailto:${m.email}`}>
                  {m.email}
                </a>
              </Show>
              )
            </>
          )}
        </For>
      </span>
    </Show>
  );
}

/**
 * Why the viewer can't create a key here, and who can unblock them.
 *
 * An organization key needs two grants — "Can mint keys" and a spending
 * allowance — and pointing a member at the people named under "Can mint
 * keys" sent them to a colleague who could grant neither. A personal endpoint
 * has no organization roles or allowances; only its owner mints its keys.
 */
export function CannotMintNotice(props: { endpoint: InferenceEndpoint }) {
  return (
    <Notice tone="paper" title="You can't create keys on this endpoint">
      <Show
        when={props.endpoint.companyId}
        fallback="Only the endpoint's owner can create keys for it. Ask them to create one for you."
      >
        {(companyId) => (
          <>
            {props.endpoint.accessPolicy?.mintKeys === "selected"
              ? "Only people an owner or admin names under “Can mint keys” can create keys here, "
              : "Only its owners and admins can create keys here, "}
            and creating one also needs a spending allowance, which owners and admins set in{" "}
            <a class="text-link" href={`/credits?company=${encodeURIComponent(companyId())}`}>
              Credits & usage
            </a>
            . Ask an owner or admin to give you both, or to create a key for you.{" "}
            <EndpointManagers endpoint={props.endpoint} prefix="Owners and admins:" />
          </>
        )}
      </Show>
    </Notice>
  );
}
