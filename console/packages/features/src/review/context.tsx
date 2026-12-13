import { createSignal, For, Index, Show } from "solid-js";
import { createRetainedQuery, useQuery, useWorkspace } from "@heyditto/console-core";
import { companyAPI, queryKeys } from "@heyditto/api-client";
import { toast } from "@heyditto/console-ui";

/**
 * Who is looking and what they may do, stated on every review screen. The
 * top-bar switcher truncates on phones and never shows the role, and a
 * member who cannot retry or save deserves the names of the people who can.
 */
export function useReviewAccess() {
  const workspace = useWorkspace();
  const company = () => workspace.activeCompany?.() ?? null;
  const members = useQuery(() => ({
    queryKey: queryKeys.companyMembers(workspace.companyId()),
    queryFn: () => companyAPI.members(workspace.companyId()),
    enabled: Boolean(workspace.companyId()) && !workspace.canManage(),
    staleTime: 60_000,
  }));
  const retained = createRetainedQuery({ query: members, scope: () => workspace.companyId() });
  const managerRows = () =>
    (retained.data() ?? []).filter(
      (m) => (m.role === "owner" || m.role === "admin") && m.status !== "invited",
    );
  const managers = () =>
    managerRows()
      .map((m) => m.name || (m.handle ? `@${m.handle}` : m.email))
      .filter(Boolean);
  /** How to reach each manager: name, handle and email where the API gives them. */
  const contacts = () =>
    managerRows().map((m) => ({
      name: m.name || (m.handle ? `@${m.handle}` : m.email),
      handle: m.handle,
      email: m.email,
    }));
  const workspaceName = () =>
    workspace.companyId() ? (company()?.name ?? "This organization") : "Personal Ditto";
  const role = () =>
    workspace.companyId() ? (company()?.role ?? (workspace.canManage() ? "admin" : "member")) : "";
  /** "Ask Pat Lee or Sam Rivera" / "Ask an owner or admin". */
  const askWho = () => {
    const names = managers();
    if (!names.length) return "Ask an owner or admin of this organization";
    if (names.length === 1) return `Ask ${names[0]}`;
    return `Ask ${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
  };
  /** The reason a manage-only control is disabled, with who to ask. */
  const why = (action: string) =>
    `Only owners and admins can ${action} in ${workspaceName()}. ${askWho()}.`;
  return {
    canManage: () => workspace.canManage(),
    workspaceName,
    role,
    managers,
    contacts,
    askWho,
    why,
  };
}

export function ReviewWorkspaceBar() {
  const access = useReviewAccess();
  return (
    <p class="rv-context" data-testid="review-context">
      <span>
        Workspace <strong data-testid="review-workspace">{access.workspaceName()}</strong>
      </span>
      <Show
        when={access.role()}
        fallback={<span class="muted">your own account · you manage everything here</span>}
      >
        <span>
          Your role{" "}
          <strong class="rv-role" data-testid="review-role">
            {access.role()}
          </strong>
        </span>
        <Show when={!access.canManage()}>
          <span class="muted" data-testid="review-managers">
            <Show when={access.contacts().length} fallback="Owners and admins manage Review here">
              Owners and admins:{" "}
              {/* Index, not For: contacts are rebuilt from each members read,
                  so keying by object would remount every row on a refetch. */}
              <Index each={access.contacts()}>
                {(contact, index) => (
                  <>
                    {index ? ", " : ""}
                    <Show when={contact().email} fallback={contact().name}>
                      <a
                        class="text-link rv-contact"
                        href={`mailto:${contact().email}`}
                        data-testid="review-manager-contact"
                      >
                        {contact().name}
                      </a>
                    </Show>
                    <Show when={contact().handle}> (@{contact().handle})</Show>
                  </>
                )}
              </Index>
            </Show>
          </span>
        </Show>
      </Show>
    </p>
  );
}

export type WorkspaceChoice = { companyId: string; name: string; role?: string };

/** Every workspace the viewer can switch to, except the current one. */
export function useOtherWorkspaces() {
  const workspace = useWorkspace();
  return (): WorkspaceChoice[] =>
    [
      { companyId: "", name: "Personal Ditto", role: "owner" },
      ...(workspace.companies?.() ?? []).map((c) => ({
        companyId: c.id,
        name: c.name,
        role: c.role || "member",
      })),
    ].filter((choice) => choice.companyId !== workspace.companyId());
}

/**
 * A switch asked for from the runs search ("found in another workspace"):
 * the next runs table to mount scrolls itself into view, instead of leaving
 * the reader at the old page's scroll offset in the middle of another page.
 */
let runsScrollPending = false;
export function consumeRunsScroll() {
  const pending = runsScrollPending;
  runsScrollPending = false;
  return pending;
}
/** Bumped when something asks the (already mounted) runs table to show itself. */
const [runsScrollTick, setRunsScrollTick] = createSignal(0);
export { runsScrollTick };
/** Ask the runs table to scroll into view: now if it is mounted, or when it mounts. */
export function requestRunsScroll() {
  runsScrollPending = true;
  setRunsScrollTick((n) => n + 1);
}

/** Switch the console to another workspace (same effect as the top-bar switcher). */
/**
 * A link opened the page in another workspace, so the console switched to
 * it: which one, said on the page (not a toast that vanishes), so the next
 * action is not taken in a workspace nobody chose.
 */
const [linkSwitch, setLinkSwitch] = createSignal<{ path: string; name: string } | null>(null);
export const noteLinkSwitch = (name: string) =>
  setLinkSwitch({ path: typeof window === "undefined" ? "" : window.location.pathname, name });

export function LinkSwitchBanner() {
  const here = () =>
    linkSwitch() && typeof window !== "undefined" && linkSwitch()!.path === window.location.pathname
      ? linkSwitch()
      : null;
  return (
    <Show when={here()}>
      {(note) => (
        <p class="rv-warn tiny" role="status" data-testid="switched-workspace">
          Switched to <strong>{note().name}</strong> to open this link: it belongs to that
          workspace. The workspace switcher shows it now; switch back there any time.{" "}
          <button type="button" class="text-link" onClick={() => setLinkSwitch(null)}>
            Dismiss
          </button>
        </p>
      )}
    </Show>
  );
}

export function useSwitchWorkspace() {
  const workspace = useWorkspace();
  return (companyId: string) =>
    workspace.select?.(companyId ? { kind: "company", companyId } : { kind: "personal" });
}

/** A row of buttons, one per other workspace: the switcher, where the question arose. */
export function WorkspaceButtons(props: {
  choices: WorkspaceChoice[];
  counts?: Record<string, number>;
  testid?: string;
}) {
  const switchTo = useSwitchWorkspace();
  return (
    <span class="rv-ws-buttons" data-testid={props.testid}>
      <For each={props.choices}>
        {(choice) => (
          <button
            type="button"
            class="rv-ws-button"
            onClick={() => {
              // Say that the whole console moved, not just this list.
              toast.success(
                `Switched the console to ${choice.name}. ${
                  choice.companyId
                    ? `Your role there: ${choice.role ?? "member"}${choice.role === "owner" || choice.role === "admin" ? ", so you can change settings and start reviews." : "."}`
                    : "It's your own workspace, so you manage everything there."
                }`,
              );
              if (props.counts) runsScrollPending = true;
              switchTo(choice.companyId);
            }}
            data-company-id={choice.companyId}
            title={`Switch the console to ${choice.name}`}
          >
            Switch to {choice.name}
            <Show when={props.counts?.[choice.companyId]}>
              {(n) => (
                <span class="num">
                  {" · "}
                  {n()} {n() === 1 ? "match" : "matches"}
                </span>
              )}
            </Show>
          </button>
        )}
      </For>
    </span>
  );
}
