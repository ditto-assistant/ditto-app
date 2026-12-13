import { createMemo, createSignal, type JSX, Show } from "solid-js";
import type { MCPTool, RequiredConnection } from "@heyditto/api-client";
import {
  Checkbox,
  Chip,
  Field,
  Input,
  KeyedFor,
  Notice,
  Pill,
  Segmented,
} from "@heyditto/console-ui";
import { siblingConsoleURL } from "@heyditto/console-core";
import {
  APP_SLUG,
  MAX_MEMBER_APPS,
  type MemberMode,
  memberMode,
  partitionSelection,
  type SearchHit,
  searchSources,
  type SourceEntry,
  sourceLabel,
} from "./toolSelection";

/**
 * The endpoint tool picker, organised the way the people configuring it think
 * about tools (DITTO-2393):
 *
 *   1. tools I share with my team — I connect them, everyone uses that one
 *      connection;
 *   2. apps each teammate connects themselves — required (refused until they
 *      do) or optional (works without it, minus that app's tools).
 *
 * The catalog runs to hundreds of tools, so it is never listed. You search for
 * what to add; the page itself only shows what is enabled. State, saving and
 * the approval policy stay in EndpointTools; this file only draws and asks.
 */

/** How many matching sources a search shows before asking for more letters. */
const RESULT_SOURCES = 5;
/** Matching tools shown per source before "Show all". */
const RESULT_TOOLS = 6;

export type PickerContext = {
  isOrg: boolean;
  companyId: string;
  /** Endpoint manager, nothing saving: may change which tools are enabled. */
  canEditTools: () => boolean;
  /** Organization owner/admin, nothing saving: may change who connects what. */
  canEditMembers: () => boolean;
  /**
   * Whether one more app fits in `mode`'s list. The backend caps each list at
   * MAX_MEMBER_APPS and refuses the whole save past it.
   */
  memberRoom: (mode: "required" | "optional") => boolean;
  /** False while the viewer may not edit member apps at all (not just mid-save). */
  membersReadOnly: () => boolean;
  /** The backend can store optional apps (it answered the field). */
  optionalSupported: boolean;
  selected: () => Set<string>;
  pending: () => Set<string>;
  required: () => string[];
  optional: () => string[];
  approvalMode: () => string;
  autoRun: () => Set<string>;
  showDescriptions: () => boolean;
  status: (app: string) => RequiredConnection | undefined;
  statusKnown: () => boolean | undefined;
  setTools: (scope: MCPTool[], on: boolean) => void;
  /** Change who connects an app; `enable` also turns those tools on in the same save. */
  setMemberMode: (app: string, mode: MemberMode, enable?: MCPTool[]) => void;
  /** Stop asking members for an app AND turn its tools off, so nothing falls back to shared. */
  removeMemberApp: (app: string, tools: MCPTool[]) => void;
  reviewSource: (group: string) => void;
};

const available = (tools: MCPTool[]) => tools.filter((tool) => tool.enabled !== false);
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function tierNote(tool: MCPTool): string {
  if (!tool.requiresApproval) return "";
  switch (tool.tierSource) {
    case "annotations":
      return "The server says this changes or deletes things.";
    case "catalog":
      return "A Ditto tool that changes things.";
    default:
      return "Judged destructive from its name.";
  }
}

/** One tool, checkable. Shared by search results and the enabled lists. */
function ToolRow(props: { tool: MCPTool; ctx: PickerContext }) {
  const on = () => props.tool.enabled !== false && props.ctx.selected().has(props.tool.name);
  return (
    <div class="tool-picker-row" data-tool={props.tool.name}>
      <Checkbox
        checked={on()}
        disabled={!props.ctx.canEditTools() || props.tool.enabled === false}
        label={props.tool.title || props.tool.name}
        hint={
          props.tool.enabled === false
            ? `Not available to this endpoint: Ditto account access is disabled for this tool. ${props.tool.description || props.tool.name}`
            : props.ctx.showDescriptions()
              ? props.tool.description || props.tool.name
              : undefined
        }
        onChange={(next) => props.ctx.setTools([props.tool], next)}
      />
      <Show when={props.tool.enabled === false}>
        <p class="tiny muted">
          <Show when={props.ctx.companyId}>
            <a
              class="textlink"
              href={siblingConsoleURL(
                "admin",
                `/orgs/${encodeURIComponent(props.ctx.companyId)}/people`,
              )}
              target="_blank"
              rel="noopener noreferrer"
            >
              Find an owner or admin for tool access
            </a>{" "}
            to help check this endpoint account's Ditto feature access, or{" "}
          </Show>
          <a
            class="textlink"
            href={`mailto:support@heyditto.ai?subject=${encodeURIComponent(`Tool access: ${props.tool.title || props.tool.name}`)}`}
          >
            Email support
          </a>{" "}
          to check this endpoint account's tool access.
        </p>
      </Show>
      <Show when={props.tool.requiresApproval}>
        <Chip tone="coral" title={tierNote(props.tool)}>
          {on() && props.ctx.approvalMode() === "park" && !props.ctx.autoRun().has(props.tool.name)
            ? "Requires approval"
            : "Changes data"}
        </Chip>
      </Show>
    </div>
  );
}

/**
 * A bounded list of one source's tools, with its own filter once it is long
 * enough to need one. Used under an enabled source when someone asks to
 * choose individual tools — one source is never the whole catalog.
 */
function ScopedTools(props: { tools: MCPTool[]; ctx: PickerContext; label: string }) {
  const [term, setTerm] = createSignal("");
  const shown = createMemo(() => {
    const tokens = term().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return props.tools;
    return props.tools.filter((tool) => {
      const text = `${tool.name} ${tool.title} ${tool.description}`.toLowerCase();
      return tokens.every((token) => text.includes(token));
    });
  });
  return (
    <div class="stack-sm tool-picker-scoped">
      <Show when={props.tools.length > 8}>
        <Field label={`Filter ${props.label} tools`}>
          <Input
            value={term()}
            onInput={(event) => setTerm(event.currentTarget.value)}
            placeholder="create, delete, search…"
          />
        </Field>
      </Show>
      <div class="tool-picker-rows">
        <KeyedFor each={shown()} by={(tool) => tool.name}>
          {(tool) => <ToolRow tool={tool()} ctx={props.ctx} />}
        </KeyedFor>
        <Show when={!shown().length}>
          <p class="tiny muted">No {props.label} tools match.</p>
        </Show>
      </div>
    </div>
  );
}

function ModeHint(props: { mode: MemberMode; settable: boolean }) {
  return (
    <span class="tiny muted">
      {!props.settable
        ? "Runs on each teammate's own account. Required or Optional is not available for this app yet."
        : props.mode === "required"
          ? "Required: a teammate who has not connected it is refused, with a link to connect it."
          : props.mode === "optional"
            ? "Optional: works without it. A teammate who has not connected it just does not get these tools."
            : "Not set: runs on each teammate's own account when they have connected it, and a same-named organization server could answer instead. Choose Required or Optional."}
    </span>
  );
}

function MemberModeControl(props: {
  app: string;
  mode: MemberMode;
  ctx: PickerContext;
  name: string;
}) {
  return (
    <Segmented<"required" | "optional">
      label={`Is ${props.name} required or optional for teammates`}
      // Neither option is pressed while the app is on neither list.
      value={props.mode as "required" | "optional"}
      disabled={
        !props.ctx.canEditMembers() ||
        (!props.ctx.optionalSupported && props.mode === "required") ||
        (props.mode !== "shared" &&
          !props.ctx.memberRoom(props.mode === "optional" ? "required" : "optional"))
      }
      options={[
        { value: "required", label: "Required" },
        { value: "optional", label: "Optional" },
      ]}
      onChange={(next) => {
        if (next !== props.mode) props.ctx.setMemberMode(props.app, next);
      }}
    />
  );
}

/* ----------------------------------------------------------------- search */

function SearchResult(props: { hit: SearchHit; ctx: PickerContext }) {
  const [all, setAll] = createSignal(false);
  const label = () => sourceLabel(props.hit.group);
  const mode = () => memberMode(props.hit.app, props.ctx.required(), props.ctx.optional());
  const matches = () => available(props.hit.matches);
  const chosen = () => matches().filter((tool) => props.ctx.selected().has(tool.name));
  const partial = () => props.hit.matches.length < props.hit.tools.length;
  const shown = () => (all() ? props.hit.matches : props.hit.matches.slice(0, RESULT_TOOLS));
  // Each caller's own account, per the backend. Such a source cannot be shared
  // with the team — offering "Share" for Slack was the bug this replaces.
  const perMember = () => props.hit.connection === "member";
  // An older backend that labels nothing: keep the name-based behaviour.
  const legacy = () => props.hit.connection === "unknown";
  const canPin = () => props.ctx.isOrg && !!props.hit.app && (perMember() || legacy());
  // Whether an app is each teammate's own is policy, not tool availability:
  // a tool "not available to this endpoint" is judged for the endpoint's own
  // account, while a per-member app runs on each caller's. So Required /
  // Optional is offered even when none of its tools are available here (the
  // hosted be-4323 run: every Slack tool disabled for the endpoint account,
  // and no way to make Slack team-connect). Unavailable tools still cannot be
  // ticked; pinning enables only the available ones.
  const offerPin = () =>
    canPin() &&
    mode() === "shared" &&
    (perMember() ? props.hit.matches.length > 0 : matches().length > 0);
  // A pin action the viewer can actually take. When none is (not an owner or
  // admin, or both lists full), keep plain Enable so tools can still be added.
  const pinUsable = () =>
    offerPin() &&
    props.ctx.canEditMembers() &&
    (props.ctx.memberRoom("required") ||
      (props.ctx.optionalSupported && props.ctx.memberRoom("optional")));
  const shareVerb = () => props.ctx.isOrg && mode() === "shared" && !perMember();
  const scope = () => (partial() ? plural(matches().length, "match", "matches") : "all");
  return (
    <section class="tool-picker-group" data-tool-group={props.hit.group} data-search-hit>
      <div class="tool-picker-group-head">
        <div>
          <h3>{label()}</h3>
          <span class="tiny muted">
            {partial()
              ? `${plural(props.hit.matches.length, "matching tool")} of ${props.hit.tools.length}`
              : plural(props.hit.tools.length, "tool")}
            {" · "}
            {chosen().length} enabled
          </span>
        </div>
        <Show
          when={mode() !== "shared"}
          fallback={
            <Show when={props.ctx.isOrg && perMember()}>
              <Chip tone="blue">Each teammate's own account</Chip>
            </Show>
          }
        >
          <Chip tone="blue">
            Teammates connect their own · {mode() === "required" ? "Required" : "Optional"}
          </Chip>
        </Show>
      </div>
      <Show when={props.ctx.isOrg && perMember() && mode() === "shared"}>
        <p class="tiny muted">
          {props.hit.app
            ? `${label()} always runs on the account of whoever calls the endpoint; it cannot be shared. Choose whether teammates must connect it.`
            : `${label()} runs on each teammate's own account. Required or Optional is not available for it yet.`}
        </p>
      </Show>
      <div class="tool-picker-actions">
        <Show when={offerPin()}>
          <Pill
            size="sm"
            disabled={!props.ctx.canEditMembers() || !props.ctx.memberRoom("required")}
            title={
              props.ctx.memberRoom("required")
                ? undefined
                : `At most ${MAX_MEMBER_APPS} required apps. Remove one first.`
            }
            aria-label={`Have teammates connect ${label()} themselves`}
            onClick={() => props.ctx.setMemberMode(props.hit.app, "required", props.hit.matches)}
          >
            {perMember() ? "Required for teammates" : "Teammates connect their own"}
          </Pill>
          <Show when={perMember() && props.ctx.optionalSupported}>
            <Pill
              size="sm"
              tone="ghost"
              disabled={!props.ctx.canEditMembers() || !props.ctx.memberRoom("optional")}
              aria-label={`Make ${label()} optional for teammates`}
              onClick={() => props.ctx.setMemberMode(props.hit.app, "optional", props.hit.matches)}
            >
              Optional for teammates
            </Pill>
          </Show>
        </Show>
        <Show when={matches().length > 0 && !(perMember() && pinUsable())}>
          <Pill
            size="sm"
            tone={pinUsable() ? "ghost" : undefined}
            disabled={!props.ctx.canEditTools() || chosen().length === matches().length}
            aria-label={`${shareVerb() ? "Share" : "Enable"} ${partial() ? "matching" : "all"} ${label()} tools`}
            onClick={() => props.ctx.setTools(props.hit.matches, true)}
          >
            {shareVerb() ? "Share " : "Enable "}
            {scope()}
            {shareVerb() ? " with team" : ""}
          </Pill>
        </Show>
        <Show when={chosen().length > 0}>
          <Pill
            size="sm"
            tone="ghost"
            disabled={!props.ctx.canEditTools()}
            aria-label={`Disable ${partial() ? "matching" : "all"} ${label()} tools`}
            onClick={() => props.ctx.setTools(props.hit.matches, false)}
          >
            Turn off {partial() ? "matches" : "all"}
          </Pill>
        </Show>
      </div>
      <div class="tool-picker-rows">
        <KeyedFor each={shown()} by={(tool) => tool.name}>
          {(tool) => <ToolRow tool={tool()} ctx={props.ctx} />}
        </KeyedFor>
      </div>
      <Show when={props.hit.matches.length > RESULT_TOOLS}>
        <Pill size="sm" tone="ghost" aria-expanded={all()} onClick={() => setAll(!all())}>
          {all() ? "Show fewer" : `Show all ${props.hit.matches.length} matches`}
        </Pill>
      </Show>
    </section>
  );
}

export function ToolSearch(props: {
  sources: SourceEntry[];
  ctx: PickerContext;
  term: string;
  onTerm: (term: string) => void;
  /** True when the term names a connection that could not be opened. */
  hitsUnavailable: boolean;
  onDescriptions: (show: boolean) => void;
}) {
  const hits = createMemo(() => searchSources(props.sources, props.term));
  const toolCount = () => props.sources.reduce((sum, source) => sum + source.tools.length, 0);
  // Shortcuts, not a list: the biggest few sources by name, so a first-time
  // visitor sees what kind of thing to type.
  const shortcuts = createMemo(() =>
    [...props.sources]
      .sort((a, b) => b.tools.length - a.tools.length || a.group.localeCompare(b.group))
      .slice(0, 6),
  );
  const slug = () => props.term.trim().toLowerCase();
  return (
    <div class="stack-sm tool-picker-search">
      <Field label="Add tools">
        <Input
          type="search"
          value={props.term}
          onInput={(event) => props.onTerm(event.currentTarget.value)}
          placeholder="Search apps and tools — Jira, Slack, create issue…"
          aria-describedby="tool-picker-search-hint"
          data-testid="endpoint-tools-filter"
        />
      </Field>
      <Show
        when={props.term.trim()}
        fallback={
          <div class="stack-sm">
            <p class="tiny muted" id="tool-picker-search-hint">
              {plural(toolCount(), "tool")} from {plural(props.sources.length, "source")} can be
              added. Search by app, server or what the tool does.
            </p>
            <div class="tool-picker-actions" aria-label="Search suggestions">
              <KeyedFor each={shortcuts()} by={(source) => source.group}>
                {(source) => (
                  <Pill
                    size="sm"
                    tone="ghost"
                    onClick={() => props.onTerm(sourceLabel(source().group))}
                  >
                    {sourceLabel(source().group)}
                  </Pill>
                )}
              </KeyedFor>
            </div>
          </div>
        }
      >
        <div
          class="stack-sm"
          role="region"
          aria-label="Search results"
          data-testid="endpoint-tools-list"
        >
          <p class="tiny muted">
            {/* Only the count is announced and describes the input; the
                buttons beside it are not part of either. */}
            <span id="tool-picker-search-hint" role="status" aria-live="polite">
              {hits().length
                ? `${plural(hits().length, "source")} match "${props.term.trim()}".`
                : `Nothing matches "${props.term.trim()}".`}
            </span>{" "}
            <button
              type="button"
              class="textlink tool-picker-clear"
              onClick={() => props.onTerm("")}
            >
              Clear search
            </button>
            <Show when={hits().length > 0}>
              {" · "}
              <button
                type="button"
                class="textlink tool-picker-clear"
                aria-pressed={props.ctx.showDescriptions()}
                onClick={() => props.onDescriptions(!props.ctx.showDescriptions())}
              >
                {props.ctx.showDescriptions() ? "Hide descriptions" : "Show descriptions"}
              </button>
            </Show>
          </p>
          <Show
            when={hits().length > 0}
            fallback={
              <Show
                when={!props.hitsUnavailable}
                fallback={
                  <Notice tone="coral" title="That connection could not be opened">
                    Nothing here matches, because the connection your search names did not open —
                    see the message above. Its tools will reappear once it is reconnected.
                  </Notice>
                }
              >
                <Notice title="No matching tools">
                  Try an app or server name, or what the tool does.
                  <Show
                    when={
                      props.ctx.isOrg &&
                      !props.ctx.membersReadOnly() &&
                      APP_SLUG.test(slug()) &&
                      slug().length <= 64 &&
                      !props.ctx.required().includes(slug()) &&
                      !props.ctx.optional().includes(slug())
                    }
                  >
                    <p class="tiny">
                      If <code>{slug()}</code> is an app your teammates connect in their own Ditto
                      accounts, you can still ask for it.{" "}
                      <Pill
                        size="sm"
                        tone="ghost"
                        disabled={!props.ctx.canEditMembers() || !props.ctx.memberRoom("required")}
                        onClick={() => {
                          props.ctx.setMemberMode(slug(), "required");
                          props.onTerm("");
                        }}
                      >
                        Teammates connect “{slug()}” themselves
                      </Pill>
                    </p>
                  </Show>
                </Notice>
              </Show>
            }
          >
            <KeyedFor each={hits().slice(0, RESULT_SOURCES)} by={(hit) => hit.group}>
              {(hit) => <SearchResult hit={hit()} ctx={props.ctx} />}
            </KeyedFor>
            <Show when={hits().length > RESULT_SOURCES}>
              <p class="tiny muted">
                {plural(hits().length - RESULT_SOURCES, "more source")} match. Add a word to narrow
                it down.
              </p>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/* ----------------------------------------------------------- enabled lists */

function Expander(props: { open: boolean; onToggle: () => void; label: string; count: number }) {
  return (
    <Pill
      size="sm"
      tone="ghost"
      aria-expanded={props.open}
      aria-label={`${props.open ? "Hide" : "Choose"} ${props.label} tools`}
      onClick={props.onToggle}
    >
      {props.open ? "Done" : `Choose tools (${props.count})`}
    </Pill>
  );
}

function chosenSummary(chosen: MCPTool[]): string {
  const names = chosen.map((tool) => tool.title || tool.name);
  return names.length <= 4
    ? names.join(", ")
    : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

export function EnabledLists(props: {
  sources: SourceEntry[];
  ctx: PickerContext;
  expanded: Record<string, boolean>;
  onExpand: (key: string, open: boolean) => void;
}): JSX.Element {
  const memberApps = createMemo(() => [...props.ctx.required(), ...props.ctx.optional()]);
  const lists = createMemo(() =>
    partitionSelection(
      props.sources,
      props.ctx.selected(),
      props.ctx.isOrg ? memberApps() : [],
      props.ctx.isOrg,
    ),
  );
  const sharedCount = () => lists().shared.reduce((sum, source) => sum + source.chosen.length, 0);
  return (
    <>
      <section class="stack-sm tool-picker-list" aria-labelledby="tool-picker-shared-title">
        <div class="tool-picker-group-head">
          <h3 id="tool-picker-shared-title">
            {props.ctx.isOrg ? "Shared with your team" : "Enabled tools"}
          </h3>
          <span class="tiny muted">{plural(sharedCount(), "tool")}</span>
        </div>
        <p class="tiny muted">
          {props.ctx.isOrg
            ? "Ditto's own tools and your organization's connections. Everyone calling the endpoint uses the same one."
            : "These run on your own connections."}
        </p>
        <Show
          when={lists().shared.length > 0}
          fallback={
            <p class="tiny muted tool-picker-empty">
              Nothing {props.ctx.isOrg ? "shared" : "enabled"} yet. Search above to add tools.
            </p>
          }
        >
          <KeyedFor each={lists().shared} by={(source) => source.group}>
            {(source) => {
              const key = () => `shared:${source().group}`;
              const label = () => sourceLabel(source().group);
              const open = () => props.expanded[key()] ?? false;
              return (
                <div class="tool-picker-group" data-enabled-source={source().group}>
                  <div class="tool-picker-group-head">
                    <div>
                      <strong>{label()}</strong>
                      <span class="tiny muted" style={{ display: "block" }}>
                        {source().chosen.length} of {available(source().tools).length} tools ·{" "}
                        {chosenSummary(source().chosen)}
                      </span>
                    </div>
                    <div class="tool-picker-actions">
                      <Expander
                        open={open()}
                        label={label()}
                        count={source().tools.length}
                        onToggle={() => props.onExpand(key(), !open())}
                      />
                      <Show
                        when={props.ctx.isOrg && source().app && source().connection === "unknown"}
                      >
                        <Pill
                          size="sm"
                          tone="ghost"
                          disabled={
                            !props.ctx.canEditMembers() || !props.ctx.memberRoom("required")
                          }
                          aria-label={`Have teammates connect ${label()} themselves instead`}
                          onClick={() => props.ctx.setMemberMode(source().app, "required")}
                        >
                          Teammates connect their own instead
                        </Pill>
                      </Show>
                      <Show when={source().tools.some((tool) => tool.requiresApproval)}>
                        <Pill
                          size="sm"
                          tone="ghost"
                          aria-label={`View ${source().group} tools that change data`}
                          onClick={() => props.ctx.reviewSource(source().group)}
                        >
                          Tools that change data
                        </Pill>
                      </Show>
                      <Pill
                        size="sm"
                        tone="ghost"
                        disabled={!props.ctx.canEditTools()}
                        aria-label={`Remove ${label()} from this endpoint`}
                        onClick={() => props.ctx.setTools(source().tools, false)}
                      >
                        Remove
                      </Pill>
                    </div>
                  </div>
                  <Show when={open()}>
                    <ScopedTools tools={source().tools} ctx={props.ctx} label={label()} />
                  </Show>
                </div>
              );
            }}
          </KeyedFor>
        </Show>
      </section>

      <Show when={props.ctx.isOrg}>
        <section
          class="stack-sm tool-picker-list"
          id="endpoint-tools-connections"
          aria-labelledby="tool-picker-member-title"
        >
          <div class="tool-picker-group-head">
            <h3 id="tool-picker-member-title">Teammates connect their own</h3>
            <span class="tiny muted">{plural(lists().member.length, "app")}</span>
          </div>
          <p class="tiny muted">
            Each person calling this endpoint uses their own account for these apps — never yours,
            and never the organization's connection of the same name. A Jira ticket is filed as the
            teammate who asked for it.
          </p>
          <Show when={!props.ctx.optionalSupported}>
            <p class="tiny muted">
              This Ditto backend cannot store optional apps yet, so every app here is required.
            </p>
          </Show>
          <Show when={!props.ctx.memberRoom("required") || !props.ctx.memberRoom("optional")}>
            <p class="tiny muted" role="status">
              {MAX_MEMBER_APPS} apps is the most each list can hold. Remove one to add another.
            </p>
          </Show>
          <Show when={props.ctx.membersReadOnly()}>
            <Notice title="Set by an owner or admin">
              An organization owner or admin chooses which apps teammates connect themselves.
            </Notice>
          </Show>
          <Show
            when={lists().member.length > 0}
            fallback={
              <p class="tiny muted tool-picker-empty">
                None yet. Search for an app above and choose{" "}
                <strong>Teammates connect their own</strong>.
              </p>
            }
          >
            <KeyedFor each={lists().member} by={(entry) => entry.key}>
              {(entry) => {
                const key = () => `member:${entry().key}`;
                // Each teammate's own account per the backend, so there is no
                // shared connection to hand the app back to.
                const perMember = () =>
                  entry().tools.length > 0 &&
                  entry().tools.every((tool) => tool.connection === "member");
                const open = () => props.expanded[key()] ?? false;
                const mode = () =>
                  memberMode(entry().app, props.ctx.required(), props.ctx.optional());
                const row = () => props.ctx.status(entry().app);
                const name = () =>
                  row()?.name ||
                  (entry().groups.length === 1 ? sourceLabel(entry().groups[0]!) : entry().app);
                return (
                  <div
                    class="tool-picker-group"
                    data-required-app={entry().app || undefined}
                    data-member-source={entry().key}
                  >
                    <div class="tool-picker-group-head">
                      <div>
                        <strong>{name()}</strong> <span class="tiny muted mono">{entry().app}</span>
                        <span class="tiny muted" style={{ display: "block" }}>
                          {entry().tools.length
                            ? `${entry().chosen.length} of ${available(entry().tools).length} tools enabled`
                            : "No tools from this app in this endpoint's catalog yet"}
                          {/* /connections reports pinned apps only; say nothing
                              about one it did not answer for. */}
                          <Show when={props.ctx.statusKnown() && row()}>
                            {" · "}
                            <Show
                              when={row()?.connected}
                              fallback={
                                <>
                                  <Chip tone="amber">You have not connected it</Chip>{" "}
                                  <Show when={row()?.connectUrl}>
                                    <a
                                      class="textlink"
                                      href={row()?.connectUrl}
                                      target="_blank"
                                      rel="noopener"
                                    >
                                      Connect yours
                                    </a>
                                  </Show>
                                </>
                              }
                            >
                              <Chip tone="green">Your connection</Chip>
                            </Show>
                          </Show>
                        </span>
                      </div>
                      <Show when={entry().app}>
                        <MemberModeControl
                          app={entry().app}
                          mode={mode()}
                          ctx={props.ctx}
                          name={name()}
                        />
                      </Show>
                    </div>
                    <ModeHint mode={mode()} settable={!!entry().app} />
                    <div class="tool-picker-actions">
                      <Show when={entry().tools.length > 0}>
                        <Expander
                          open={open()}
                          label={name()}
                          count={entry().tools.length}
                          onToggle={() => props.onExpand(key(), !open())}
                        />
                      </Show>
                      <Show when={entry().pinned && !perMember()}>
                        <Pill
                          size="sm"
                          tone="ghost"
                          disabled={!props.ctx.canEditMembers()}
                          aria-label={`Share your ${name()} connection with the team instead`}
                          onClick={() => props.ctx.setMemberMode(entry().app, "shared")}
                        >
                          Share my connection instead
                        </Pill>
                      </Show>
                      <Pill
                        size="sm"
                        tone="ghost"
                        disabled={
                          entry().pinned ? !props.ctx.canEditMembers() : !props.ctx.canEditTools()
                        }
                        aria-label={`Remove ${name()} from this endpoint`}
                        onClick={() =>
                          // Pinned: unpin and drop every stored name of the
                          // app at once, so nothing revives unpinned. Unpinned:
                          // the same as Remove on a shared source — turn its
                          // available tools off, which needs no org authority.
                          entry().pinned
                            ? props.ctx.removeMemberApp(entry().app, entry().tools)
                            : props.ctx.setTools(entry().tools, false)
                        }
                      >
                        Remove
                      </Pill>
                    </div>
                    <Show when={entry().tools.length > 0 && entry().chosen.length === 0}>
                      <p class="tiny muted">
                        No {name()} tools are enabled, so teammates' connections are not used yet.
                        Choose tools to turn some on.
                      </p>
                    </Show>
                    <Show when={open()}>
                      <ScopedTools tools={entry().tools} ctx={props.ctx} label={name()} />
                    </Show>
                  </div>
                );
              }}
            </KeyedFor>
          </Show>
          <Show when={props.ctx.statusKnown() === false && memberApps().length > 0}>
            <p class="tiny muted">
              Your connected apps could not be read just now, so whether you have each one is
              unknown.
            </p>
          </Show>
        </section>
      </Show>
    </>
  );
}
