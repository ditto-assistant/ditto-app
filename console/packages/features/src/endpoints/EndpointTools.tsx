import { batch, createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import { createMutation } from "@tanstack/solid-query";
import {
  type InferenceEndpoint,
  inferenceAPI,
  type MCPTool,
  queryKeys,
} from "@heyditto/api-client";
import {
  Checkbox,
  Dialog,
  Pill,
  errorMessage,
  Field,
  Input,
  LoadingRows,
  Notice,
  QueryView,
  Select,
  toast,
} from "@heyditto/console-ui";
import { EndpointManagers } from "./EndpointManagers";
import {
  createQuery,
  createRetainedQuery,
  siblingConsoleURL,
  useQuery,
} from "@heyditto/console-core";
import { useInvalidate } from "../hooks";
import {
  appToolNames,
  changeToolSelection,
  groupTools,
  MAX_MEMBER_APPS,
  type MemberMode,
  sourcesOf,
  toolReviewStatus,
  withMemberMode,
} from "./toolSelection";
import { EnabledLists, type PickerContext, ToolSearch } from "./ToolPicker";
import { readEndpointView, writeEndpointView } from "./endpointView";

function isHTTPSURL(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Plain wording for a machine reason code. Unknown codes fall back to the
 * honest generic rather than being dropped: a connection that failed for a
 * reason this build has no words for still has missing tools.
 */
function reasonText(reason: string): string {
  switch (reason) {
    case "oauth_not_connected":
      return "its authorization is gone";
    case "oauth_error":
      return "its authorization could not be refreshed, which may be temporary";
    default:
      return "it could not be opened";
  }
}

/**
 * What an endpoint may call, and what happens when it calls something
 * dangerous.
 *
 * The catalog comes from the ENDPOINT, not from whoever is looking at it. An
 * organization endpoint executes as its own user and reaches the organization's
 * MCP connections, so a manager reading the caller-scoped list was being shown
 * their own account's tools — neither what they could select nor what the
 * endpoint would run.
 */

const APPROVAL_MODES = [
  { value: "park", label: "Hold for approval" },
  { value: "warn", label: "Run, but record" },
  { value: "off", label: "Run unattended" },
] as const;
type ToolChanges = {
  tools?: string[];
  toolApprovalMode?: string;
  autoApproveTools?: string[];
  clientApprovals?: boolean;
  requiredConnections?: string[];
  optionalConnections?: string[];
};

function approvalModeHint(mode: string): string {
  switch (mode) {
    case "off":
      return "Destructive tools run with no record. Only sensible where nothing selected below can do damage.";
    case "warn":
      return "Destructive tools still run, and each one is recorded and notified as though it had been held. Use this to see what would stop before you stop it.";
    default:
      return "Changes and deletions wait for an owner or admin. The caller is told the call was queued.";
  }
}

/** Where the destructive classification came from. */
function tierNote(tool: MCPTool): string {
  if (!tool.requiresApproval) return "";
  switch (tool.tierSource) {
    case "annotations":
      return "The server says this changes or deletes things.";
    case "catalog":
      return "A Ditto tool that changes things.";
    default:
      // Worth being honest about: this one is a guess from the tool's name, and
      // an operator may reasonably decide it is wrong for their server.
      return "Judged destructive from its name.";
  }
}

export function EndpointTools(props: {
  endpoint: InferenceEndpoint;
  companyName?: string;
  viewerId?: string;
  /** The caller's org-level role gate; the endpoint's own policy can widen it. */
  canManage: boolean;
}) {
  const invalidate = useInvalidate();
  const [filter, setFilter] = createSignal("");
  const [showDescriptions, setShowDescriptions] = createSignal(false);
  const [selected, setSelected] = createSignal<string[]>(props.endpoint.tools);
  const [mode, setMode] = createSignal(props.endpoint.toolApprovalMode || "off");
  const [autoRun, setAutoRun] = createSignal<string[]>(props.endpoint.autoApproveTools);
  const [clientApprovals, setClientApprovals] = createSignal(props.endpoint.clientApprovals);
  // Who connects each app, held locally so a save shows at once and a failed
  // one rolls back. Followed from the endpoint like clientApprovals below.
  const [requiredApps, setRequiredApps] = createSignal(props.endpoint.requiredConnections ?? []);
  const [optionalApps, setOptionalApps] = createSignal(props.endpoint.optionalConnections ?? []);
  let heldMemberApps: { required: string[]; optional: string[] } | undefined;
  /** An endpoint change that arrived during this scope's save (see below). */
  let heldClientApprovals: boolean | undefined;
  const [expanded, setExpanded] = createSignal<Record<string, boolean>>({});
  const [exceptionDialog, setExceptionDialog] = createSignal(false);
  const [exceptionFilter, setExceptionFilter] = createSignal("");
  const [reviewGroup, setReviewGroup] = createSignal<string>();
  const [reviewFilter, setReviewFilter] = createSignal("");
  const [lateApprovalDialog, setLateApprovalDialog] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [savingSelection, setSavingSelection] = createSignal(false);
  const [pendingToolNames, setPendingToolNames] = createSignal(new Set<string>());
  const [saveState, setSaveState] = createSignal("Changes save automatically.");
  const [saveError, setSaveError] = createSignal("");
  const [savingScope, setSavingScope] = createSignal("");
  let scopeRevision = 0;
  const endpointScope = createMemo(() => JSON.stringify([props.viewerId, props.endpoint.id]));
  const [restoredScope, setRestoredScope] = createSignal("");
  createEffect(
    on(endpointScope, () => {
      scopeRevision += 1;
      setExceptionDialog(false);
      setReviewGroup(undefined);
      setLateApprovalDialog(false);
      setClientApprovals(props.endpoint.clientApprovals);
      heldClientApprovals = undefined;
      setRequiredApps(props.endpoint.requiredConnections ?? []);
      setOptionalApps(props.endpoint.optionalConnections ?? []);
      heldMemberApps = undefined;
      setReviewFilter("");
      setExceptionFilter("");
      const saved = readEndpointView(props.viewerId, props.endpoint.id);
      setFilter(saved.filter);
      setShowDescriptions(saved.showDescriptions);
      setExpanded(saved.expanded);
      setPendingToolNames(new Set<string>());
      setSaveError("");
      setSaveState("Changes save automatically.");
      setRestoredScope(endpointScope());
    }),
  );
  createEffect(() => {
    if (restoredScope() !== endpointScope()) return;
    writeEndpointView(props.viewerId, props.endpoint.id, {
      filter: filter(),
      showDescriptions: showDescriptions(),
      expanded: expanded(),
    });
  });

  const catalog = useQuery(() => ({
    queryKey: queryKeys.endpointTools(props.endpoint.id),
    queryFn: () => inferenceAPI.endpointTools(props.endpoint.id),
    enabled: !!props.endpoint.id,
  }));

  // Reseed when a different endpoint renders through the same component, and
  // when the server answers with a selection this page has not seen. A refetch
  // for the saving scope must not replace its pending optimistic settings.
  // A different scope still receives its own catalog while that save finishes.
  createEffect(() => {
    const data = catalog.isSuccess ? catalog.data : undefined;
    if (!data || (saving() && savingScope() === endpointScope())) return;
    setSelected(data.selected);
    setMode(data.toolApprovalMode || "off");
    setAutoRun(data.autoApproveTools);
  });
  // The tools catalog does not carry it; the endpoint does. Follow the
  // endpoint only when its value changes (someone else's edit, or the refetch
  // after a save), never on a save finishing, so a saved toggle does not snap
  // back to an endpoint object that has not refreshed yet. A change that lands
  // during this scope's save is held and applied when the save ends.
  createEffect(
    on(
      () => props.endpoint.clientApprovals,
      (next) => {
        if (saving() && savingScope() === endpointScope()) {
          heldClientApprovals = next;
          return;
        }
        setClientApprovals(next);
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      () => [props.endpoint.requiredConnections, props.endpoint.optionalConnections] as const,
      ([required, optional]) => {
        const next = { required: required ?? [], optional: optional ?? [] };
        if (saving() && savingScope() === endpointScope()) {
          heldMemberApps = next;
          return;
        }
        batch(() => {
          setRequiredApps(next.required);
          setOptionalApps(next.optional);
        });
      },
      { defer: true },
    ),
  );

  const save = createMutation(() => ({
    mutationFn: (input: { endpointId: string; companyId: string; patch: ToolChanges }) =>
      inferenceAPI.update(input.endpointId, input.patch),
    onSuccess: (_result, input) => {
      return invalidate(
        queryKeys.endpointTools(input.endpointId),
        queryKeys.endpoints(input.companyId),
        queryKeys.endpoints(""),
        ...(input.patch.requiredConnections || input.patch.optionalConnections
          ? [queryKeys.endpointConnections(input.endpointId)]
          : []),
      );
    },
  }));

  // One request per action, held through the catalog refresh. A second action
  // cannot race a whole-selection PATCH or an older catalog response.
  const persist = async (input: ToolChanges): Promise<void> => {
    if (saving() || !canManage()) return;
    // Who connects an app is organization policy (owner or admin), like the
    // approval mode; an endpoint-level manage grant does not reach it.
    const membersChange =
      input.requiredConnections !== undefined || input.optionalConnections !== undefined;
    if (
      (membersChange ||
        input.toolApprovalMode !== undefined ||
        input.clientApprovals !== undefined) &&
      !props.canManage
    )
      return;
    const revision = scopeRevision;
    const endpointId = props.endpoint.id;
    const companyId = props.endpoint.companyId;
    const endpointName = props.endpoint.name;
    const before = {
      tools: selected(),
      toolApprovalMode: mode(),
      autoApproveTools: autoRun(),
      clientApprovals: clientApprovals(),
      requiredConnections: requiredApps(),
      optionalConnections: optionalApps(),
    };
    const nextTools = new Set(input.tools ?? before.tools);
    const previousTools = new Set(before.tools);
    // One batch: an app moving from required to optional must never be in
    // neither list, even for a tick, or its row unmounts and remounts.
    batch(() => {
      setSavingSelection(!!input.tools);
      setPendingToolNames(
        new Set(
          [...new Set([...before.tools, ...nextTools])].filter(
            (name) => previousTools.has(name) !== nextTools.has(name),
          ),
        ),
      );
      setSaving(true);
      setSavingScope(endpointScope());
      setSaveError("");
      if (input.tools) setSelected(input.tools);
      if (input.autoApproveTools) setAutoRun(input.autoApproveTools);
      if (input.toolApprovalMode) setMode(input.toolApprovalMode);
      if (input.clientApprovals !== undefined) setClientApprovals(input.clientApprovals);
      if (input.requiredConnections) setRequiredApps(input.requiredConnections);
      if (input.optionalConnections) setOptionalApps(input.optionalConnections);
    });
    try {
      await save.mutateAsync({ endpointId, companyId, patch: input });
      if (scopeRevision === revision) setSaveState("Saved. Changes apply to this endpoint.");
    } catch (cause) {
      if (scopeRevision === revision) {
        batch(() => {
          setSelected(before.tools);
          setMode(before.toolApprovalMode);
          setAutoRun(before.autoApproveTools);
          setClientApprovals(before.clientApprovals);
          setRequiredApps(before.requiredConnections);
          setOptionalApps(before.optionalConnections);
          setSaveError(
            "Changes could not be saved. Your previous settings are restored. Try again.",
          );
        });
      }
      toast.error(`${endpointName}: ${errorMessage(cause)}`);
    } finally {
      if (heldClientApprovals !== undefined) {
        if (scopeRevision === revision) setClientApprovals(heldClientApprovals);
        heldClientApprovals = undefined;
      }
      if (heldMemberApps) {
        const held = heldMemberApps;
        if (scopeRevision === revision)
          batch(() => {
            setRequiredApps(held.required);
            setOptionalApps(held.optional);
          });
        heldMemberApps = undefined;
      }
      setSaving(false);
      setSavingSelection(false);
      setPendingToolNames(new Set<string>());
    }
  };

  /**
   * Auto-saved, unlike the Configuration tab's one big form. Someone arriving
   * here from the connect wizard is answering "which of these may it use", one
   * checkbox at a time; a Save button at the bottom of a long list is a way to
   * lose the answer.
   */
  const toggleTool = (name: string, on: boolean): void => {
    const tool = catalog.data?.tools.find((tool) => tool.name === name);
    if (tool) toggleTools([tool], on);
  };

  const toggleTools = (scope: MCPTool[], on: boolean): void => {
    const tools = changeToolSelection(selected(), scope, on);
    void persist({
      tools,
      autoApproveTools: autoRun().filter((name) => tools.includes(name)),
    });
  };

  const toggleAutoRun = (name: string, on: boolean): void => {
    const next = on ? [...new Set([...autoRun(), name])] : autoRun().filter((t) => t !== name);
    void persist({ autoApproveTools: next });
  };

  const setApprovalMode = (next: string): void => {
    void persist({ toolApprovalMode: next });
  };

  const sourceGroups = createMemo(() =>
    groupTools(catalog.isSuccess ? (catalog.data?.tools ?? []) : [], ""),
  );

  const sourceGroupMap = createMemo(() => new Map(sourceGroups()));
  const reviewTools = createMemo(() =>
    (sourceGroupMap().get(reviewGroup() ?? "") ?? []).filter((tool) => tool.requiresApproval),
  );
  const matchingReviewTools = createMemo(() =>
    reviewTools().filter((tool) =>
      [tool.title, tool.name, tool.description].some((value) =>
        value.toLowerCase().includes(reviewFilter().trim().toLowerCase()),
      ),
    ),
  );

  /**
   * Connections that could not be opened, so their tools are ABSENT from the
   * list above rather than merely unselected. Nothing else on this screen can
   * express that difference: both look like a shorter catalog.
   */
  const unavailableSources = createMemo(() =>
    catalog.isSuccess ? catalog.data.unavailableSources : [],
  );

  /**
   * True when the current search would have matched a connection that failed
   * to open. Searching `sn118` and being told "no matching tools" is a wrong
   * answer when the real one is "that server is disconnected".
   */
  const searchHitsUnavailable = createMemo(() => {
    const tokens = filter().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    return unavailableSources().some((source) => {
      const text = `${source.prefix} ${source.name}`.toLowerCase();
      return tokens.every((token) => text.includes(token));
    });
  });

  const selectedSet = () => new Set(selected());
  const autoRunSet = () => new Set(autoRun());
  const gatedSelected = createMemo(() => {
    const data = catalog.isSuccess ? catalog.data : undefined;
    if (!data) return [] as MCPTool[];
    return data.tools.filter((tool) => tool.requiresApproval && selectedSet().has(tool.name));
  });

  const allowedWithoutAsking = createMemo(() =>
    gatedSelected().filter((tool) => autoRunSet().has(tool.name)),
  );

  // Resolved the same way the Access tab does, and for the same reason: an
  // endpoint-level `manage` grant widens a plain member's organization role, so
  // the org role alone is a floor rather than the answer. Reading it from the
  // endpoint's own policy keeps this tab and the Access tab beside it from
  // disagreeing about who may edit. Retained so a background refetch cannot
  // flip the controls to read-only under someone mid-edit.
  const accessQuery = createQuery(() => ({
    queryKey: queryKeys.endpointAccess(props.endpoint.id),
    queryFn: () => inferenceAPI.access(props.endpoint.id),
    enabled: !!props.endpoint.id && !!props.endpoint.companyId,
  }));
  const access = createRetainedQuery({
    query: accessQuery,
    scope: () => props.endpoint.id,
  });
  const canManage = () => access.data()?.canManage ?? props.canManage;

  const disabled = () => !canManage() || saving();
  const savingHere = () => saving() && savingScope() === endpointScope();
  const savingSelectionHere = () => savingHere() && savingSelection();

  const isOrg = () => !!props.endpoint.companyId;
  const sources = createMemo(() => sourcesOf(catalog.isSuccess ? (catalog.data?.tools ?? []) : []));

  // The signed-in person's own status for each member app, so a manager can
  // see at a glance whether their own account would be refused.
  const statusQuery = useQuery(() => ({
    queryKey: queryKeys.endpointConnections(props.endpoint.id),
    queryFn: () => inferenceAPI.connections(props.endpoint.id),
    enabled: !!props.endpoint.id && isOrg() && requiredApps().length + optionalApps().length > 0,
  }));
  // Retained per endpoint, so a background refetch keeps the chips on screen.
  const status = createRetainedQuery({ query: statusQuery, scope: () => props.endpoint.id });

  const memberLists = () => ({ required: requiredApps(), optional: optionalApps() });
  const memberPatch = (lists: { required: string[]; optional: string[] }): ToolChanges => {
    const patch: ToolChanges = { requiredConnections: lists.required };
    // Never send a field the backend does not have: an older one would drop
    // it silently and the page would claim an app is optional when it is not.
    if (props.endpoint.optionalConnections !== undefined)
      patch.optionalConnections = lists.optional;
    return patch;
  };

  const picker: PickerContext = {
    get isOrg() {
      return isOrg();
    },
    get companyId() {
      return props.endpoint.companyId;
    },
    get optionalSupported() {
      return props.endpoint.optionalConnections !== undefined;
    },
    canEditTools: () => !disabled(),
    canEditMembers: () => props.canManage && !disabled(),
    membersReadOnly: () => !props.canManage,
    memberRoom: (list) =>
      (list === "required" ? requiredApps() : optionalApps()).length < MAX_MEMBER_APPS,
    selected: selectedSet,
    pending: pendingToolNames,
    required: requiredApps,
    optional: optionalApps,
    approvalMode: mode,
    autoRun: autoRunSet,
    showDescriptions,
    status: (app) => status.data()?.connections.find((row) => row.app === app),
    statusKnown: () => status.data()?.known,
    setTools: toggleTools,
    setMemberMode: (app: string, next: MemberMode, enable?: MCPTool[]) => {
      // A backend without the field would drop the optional list and report
      // success while the app stayed where it was.
      if (next === "optional" && props.endpoint.optionalConnections === undefined) {
        toast.error("Optional apps are not available on this backend yet.");
        return;
      }
      const lists = withMemberMode(app, next, memberLists());
      // The backend refuses a list past its cap; say so here instead of
      // sending a save that cannot succeed.
      if (lists.required.length > MAX_MEMBER_APPS || lists.optional.length > MAX_MEMBER_APPS) {
        toast.error(`At most ${MAX_MEMBER_APPS} apps per list. Remove one first.`);
        return;
      }
      const patch = memberPatch(lists);
      if (enable?.length) {
        const tools = changeToolSelection(selected(), enable, true);
        patch.tools = tools;
        patch.autoApproveTools = autoRun().filter((name) => tools.includes(name));
      }
      void persist(patch);
    },
    removeMemberApp: (app: string, tools: MCPTool[]) => {
      // One save for both halves. Unpinning first and disabling second would
      // leave a window where the app's tools run on the shared connection.
      // Every stored name of the app goes, available or not, in this catalog
      // or not, and its run-without-asking exceptions with it: otherwise a
      // tool that becomes available again would run unpinned.
      const names = appToolNames(
        app,
        [...selected(), ...autoRun()],
        [...(catalog.isSuccess ? (catalog.data?.tools ?? []) : []), ...tools],
        [...requiredApps(), ...optionalApps()],
      );
      const patch = app ? memberPatch(withMemberMode(app, "shared", memberLists())) : {};
      const kept = selected().filter(
        (name) => !names.has(name) && !tools.some((t) => t.name === name),
      );
      patch.tools = kept;
      patch.autoApproveTools = autoRun().filter((name) => kept.includes(name));
      void persist(patch);
    },
    reviewSource: (group: string) => {
      setReviewFilter("");
      setReviewGroup(group);
    },
  };

  return (
    <QueryView
      query={catalog}
      scope={() => props.endpoint.id}
      loading={
        <div class="stack-sm" role="status" aria-busy="true">
          <p>Loading tools…</p>
          <LoadingRows rows={4} />
        </div>
      }
    >
      {(data) => (
        <div class="stack-sm tool-picker">
          <p class="tiny muted">
            Tools for <strong>{props.endpoint.name}</strong> ·{" "}
            {props.endpoint.companyId
              ? props.companyName || "organization endpoint"
              : "personal endpoint"}
          </p>
          <Show when={!canManage()}>
            <Notice title="Read-only">
              {props.endpoint.companyId
                ? "Ask an organization owner or admin to enable tools for this endpoint. "
                : "Ask the endpoint owner to enable tools for this endpoint."}
              <Show when={props.endpoint.companyId}>
                <a
                  class="textlink"
                  href={siblingConsoleURL("admin", `/orgs/${props.endpoint.companyId}/people`)}
                  target="_blank"
                  rel="noopener"
                >
                  Find an owner or admin
                </a>{" "}
                <EndpointManagers endpoint={props.endpoint} prefix="They are:" />
              </Show>
            </Notice>
          </Show>

          <Show when={unavailableSources().length > 0}>
            <Notice
              tone="coral"
              title={
                unavailableSources().length === 1
                  ? "A connection could not be opened"
                  : `${unavailableSources().length} connections could not be opened`
              }
            >
              <p class="tiny">
                Their tools are missing from the list below — not unselected,{" "}
                <strong>absent</strong>. Any of them already enabled on this endpoint stay enabled
                and start working again once the connection is repaired.
              </p>
              <ul class="tiny stack-xs">
                <For each={unavailableSources()}>
                  {(source) => (
                    <li>
                      <strong>{source.name}</strong> ({source.prefix}) — {reasonText(source.reason)}
                      {". "}
                      <Show
                        when={source.personal}
                        fallback="Whoever connected it for this organization needs to reconnect it."
                      >
                        <Show
                          when={isHTTPSURL(source.reconnectUrl)}
                          fallback="Reconnect it in Ditto settings."
                        >
                          <a href={source.reconnectUrl} target="_blank" rel="noopener">
                            Reconnect it
                          </a>
                        </Show>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Notice>
          </Show>

          <div class="tool-picker-summary">
            <strong>
              {
                data().tools.filter(
                  (tool) => tool.enabled !== false && selectedSet().has(tool.name),
                ).length
              }{" "}
              {data().tools.filter((tool) => tool.enabled !== false && selectedSet().has(tool.name))
                .length === 1
                ? "tool"
                : "tools"}{" "}
              {savingSelectionHere() ? "selected · not saved yet" : "enabled"}
            </strong>
            <span class="tiny muted" role="status" aria-live="polite">
              {!canManage()
                ? "Read-only. Ask an owner or admin to make changes."
                : saving()
                  ? savingScope() === endpointScope()
                    ? "Saving changes… Not saved yet."
                    : "Finishing the previous endpoint's save…"
                  : saveError() || saveState()}
            </span>
          </div>
          <div class="tool-picker-editor">
            <div class="stack-sm tool-picker-policy">
              <Field label="Approval policy">
                <Select
                  value={mode()}
                  disabled={disabled() || !props.canManage}
                  aria-label="Approval policy"
                  onChange={(event) => setApprovalMode(event.currentTarget.value)}
                  options={APPROVAL_MODES.map((entry) => ({ ...entry }))}
                />
              </Field>
              <p class="tiny muted">
                {approvalModeHint(mode())}{" "}
                {props.canManage
                  ? "Bulk changes keep your approval policy."
                  : "Only an organization owner or admin can change approval policy."}
              </p>
              <Checkbox
                checked={clientApprovals()}
                disabled={disabled() || !props.canManage}
                label="Let the coding agent ask on native MCP"
                onChange={(on) => void persist({ clientApprovals: on })}
              />
              <p class="tiny muted">
                For <code>heyditto claude --mcp</code>, which attaches these tools to Claude Code as
                its own MCP servers. Claude Code's permission prompts replace the policy above for
                those calls, and its bypass mode (<code>--yolo</code>) runs them without asking.
                Deny rules still apply, and the router and Code Mode keep the policy above.
              </p>
              <Show when={clientApprovals()}>
                <Notice tone="coral" title="Approval is handed to the client">
                  Anyone running a native MCP session with bypass permissions can run every tool
                  selected here without being asked. Ditto still records each call.
                </Notice>
              </Show>
              <Show when={mode() === "warn"}>
                <Notice tone="coral" title="Nothing is being held">
                  This is the setting an endpoint gets when it existed before approvals did, so its
                  behaviour did not change under you. Switch to "Hold for approval" once you have
                  seen what would stop.
                </Notice>
              </Show>

              <Show when={mode() === "park" && gatedSelected().length > 0}>
                <details class="tool-picker-exceptions">
                  <summary>
                    Run specific tools without asking ({allowedWithoutAsking().length})
                  </summary>
                  <p class="tiny muted">
                    Let specific tools run anyway. They are still recorded, so you can see what
                    happened — you just are not asked first.
                  </p>
                  <Show when={allowedWithoutAsking().length > 0}>
                    <p class="tiny muted">
                      Allowed without asking:{" "}
                      {allowedWithoutAsking()
                        .map((tool) => tool.title || tool.name)
                        .join(", ")}
                      .
                    </p>
                  </Show>
                  <Pill size="sm" tone="ghost" onClick={() => setExceptionDialog(true)}>
                    Choose exceptions ({gatedSelected().length} eligible tools)
                  </Pill>
                  <Dialog
                    open={exceptionDialog()}
                    onClose={() => setExceptionDialog(false)}
                    title="Tools allowed without asking"
                    foot={<Pill onClick={() => setExceptionDialog(false)}>Done</Pill>}
                  >
                    <div class="stack-sm">
                      <p class="tiny muted">
                        These selected tools change or delete data. Checked tools run without
                        approval and are still recorded. Changes save automatically.
                      </p>
                      <Field label="Find a tool exception">
                        <Input
                          value={exceptionFilter()}
                          onInput={(event) => setExceptionFilter(event.currentTarget.value)}
                          placeholder="Create issues, delete projects…"
                        />
                      </Field>
                      <span class="tiny muted" role="status" aria-live="polite">
                        {savingHere()
                          ? "Saving changes… Not saved yet."
                          : saveError() || saveState()}
                      </span>
                      <div class="tool-picker-exception-list">
                        <For
                          each={gatedSelected().filter((tool) =>
                            [tool.title, tool.name, tool.group].some((value) =>
                              value.toLowerCase().includes(exceptionFilter().trim().toLowerCase()),
                            ),
                          )}
                        >
                          {(tool) => (
                            <Checkbox
                              checked={autoRunSet().has(tool.name)}
                              disabled={disabled()}
                              label={`Run ${tool.title || tool.name} without asking`}
                              onChange={(on) => toggleAutoRun(tool.name, on)}
                            />
                          )}
                        </For>
                        <Show
                          when={
                            !gatedSelected().some((tool) =>
                              [tool.title, tool.name, tool.group].some((value) =>
                                value
                                  .toLowerCase()
                                  .includes(exceptionFilter().trim().toLowerCase()),
                              ),
                            )
                          }
                        >
                          <p class="tiny muted">
                            No matching eligible tools. Clear your search to see all choices.
                          </p>
                        </Show>
                      </div>
                    </div>
                  </Dialog>
                </details>
              </Show>

              <Pill size="sm" tone="ghost" onClick={() => setLateApprovalDialog(true)}>
                What happens with late approvals?
              </Pill>
              <Dialog
                open={lateApprovalDialog()}
                onClose={() => setLateApprovalDialog(false)}
                title="What happens with late approvals?"
                foot={<Pill onClick={() => setLateApprovalDialog(false)}>Done</Pill>}
              >
                <p class="tiny muted">
                  An approval decided after the run has finished executes that one tool on its own.
                  It does not resume whatever the agent was doing.{" "}
                  <Show
                    when={props.canManage || !props.endpoint.companyId}
                    fallback={
                      <span>Only an organization owner or admin can review pending approvals.</span>
                    }
                  >
                    <a
                      class="textlink tool-picker-approval-link"
                      href={`/approvals?company=${encodeURIComponent(props.endpoint.companyId || "personal")}`}
                    >
                      See pending approvals
                    </a>
                  </Show>
                </p>
              </Dialog>
            </div>

            <div class="stack-sm tool-picker-catalog">
              <Show
                when={data().tools.length > 0}
                fallback={
                  <Notice title="No tools available">
                    Connect a tool server for this organization and its tools appear here.
                  </Notice>
                }
              >
                <ToolSearch
                  sources={sources()}
                  ctx={picker}
                  term={filter()}
                  onTerm={setFilter}
                  hitsUnavailable={searchHitsUnavailable()}
                  onDescriptions={setShowDescriptions}
                />
              </Show>
              <EnabledLists
                sources={sources()}
                ctx={picker}
                expanded={expanded()}
                onExpand={(key, open) => setExpanded((current) => ({ ...current, [key]: open }))}
              />
            </div>
          </div>
          <Dialog
            open={!!reviewGroup()}
            onClose={() => setReviewGroup(undefined)}
            title={`${reviewGroup() ?? "Tools"}: tools that change data`}
            foot={<Pill onClick={() => setReviewGroup(undefined)}>Done</Pill>}
          >
            <div class="stack-sm">
              <p class="tiny muted">
                {reviewTools().length} tools are marked as changing or deleting data. Review only;
                this does not run or change any tool.
              </p>
              <p class="tiny muted">
                Approval policy:{" "}
                {APPROVAL_MODES.find((option) => option.value === mode())?.label ??
                  "Run unattended"}
                . {approvalModeHint(mode())}
              </p>
              <Field label="Find a tool to review">
                <Input
                  value={reviewFilter()}
                  onInput={(event) => setReviewFilter(event.currentTarget.value)}
                  placeholder="Delete projects, update issues…"
                />
              </Field>
              <div
                class="tool-picker-exception-list"
                role="list"
                aria-label="Tools that change data"
              >
                <For each={matchingReviewTools()}>
                  {(tool) => (
                    <div
                      role="listitem"
                      class="stack-sm"
                      style={{ padding: "8px 0", "border-bottom": "1px solid var(--line)" }}
                    >
                      <strong>{tool.title || tool.name}</strong>
                      <span class="tiny muted">
                        {toolReviewStatus({
                          available: tool.enabled !== false,
                          selected: selectedSet().has(tool.name),
                          pending: savingSelectionHere() && pendingToolNames().has(tool.name),
                          policyPending: savingHere() && !savingSelectionHere(),
                          mode: mode(),
                          autoRun: autoRunSet().has(tool.name),
                        })}
                      </span>
                      <p class="tiny muted" title={tierNote(tool)}>
                        {tool.description || tool.name}
                      </p>
                    </div>
                  )}
                </For>
                <Show when={!matchingReviewTools().length}>
                  <p class="tiny muted">
                    No matching tools. Clear the search to review all marked tools.
                  </p>
                </Show>
              </div>
            </div>
          </Dialog>
          {/* The interaction with Code Mode is genuinely confusing and worth
              stating: the model sees two tools, but this selection is still
              exactly what a script can reach. */}
          <Show when={props.endpoint.codeMode}>
            <details class="tool-picker-explanation">
              <summary>Code mode is on · Details</summary>
              <p class="tiny muted">
                The agent only sees <code>search_tools</code> and <code>run_code</code>, but the
                scripts it writes can call exactly what is selected here — and each of those calls
                is held or run by the current approval policy.
              </p>
            </details>
          </Show>
        </div>
      )}
    </QueryView>
  );
}
