import { ArrowUpRight, CornerDownRight, Database, KeyRound, Users } from "lucide-solid";
import { createMemo, For, Show } from "solid-js";
import type { Company } from "@heyditto/api-client";
import { type ConsoleRoom, siblingConsoleURL } from "@heyditto/console-core";
import { Chip, CopyButton, PillLink, RoleChip, Section } from "@heyditto/console-ui";
import {
  GraphDangerZone,
  GraphPanelBody,
  GraphSettingsPanel,
  type GraphSummary,
} from "./GraphCard";
import { buildDittoTree, dittoAddress, type DittoNode, flattenDittoTree } from "./hierarchy";

/**
 * One Space's page. Which sections appear depends on the room, the way Google
 * splits Workspace from Cloud: the Admin console (people and access) shows
 * identity, access grants, move and the danger zone and points at the
 * Developer console for keys; the Developer console (build and integrate)
 * shows identity and scoped keys and, for an organization's Space, points back
 * at Admin for access. A personal Space has no Admin surface, so the Developer
 * console keeps every section for it. Deep-linkable; the breadcrumb walks back
 * up the hierarchy to the list.
 */
export function DittoDetail(props: {
  appID: string;
  /** Every Space of the same owner, so the parent chain and children resolve. */
  graphs: GraphSummary[];
  /** Owner handle without the `@` (organization slug or personal handle). */
  owner: string;
  companies: Company[];
  canManage: boolean;
  allowPromote?: boolean;
  onChanged: () => void;
  /** Where the list lives, for the breadcrumb root. */
  listHref: string;
  hrefFor: (graph: GraphSummary) => string;
  onNavigate: (to: string) => void;
  /** Which console renders this page; decides the section split. */
  room: ConsoleRoom;
  /** The organization owning this space, when any; scopes the people picker. */
  companyId?: string;
  companyName?: string;
}) {
  const nodes = createMemo(() => flattenDittoTree(buildDittoTree(props.graphs)));
  const node = createMemo<DittoNode | null>(
    () => nodes().find((n) => n.graph.appID === props.appID) ?? null,
  );
  const graph = () => node()!.graph;
  const name = () => graph().name || graph().appID;
  const parent = createMemo(() => {
    const id = node()?.graph.parentAppID;
    return id ? (nodes().find((n) => n.graph.appID === id) ?? null) : null;
  });
  const ancestors = createMemo(() => {
    const chain: DittoNode[] = [];
    const visited = new Set([props.appID]);
    let current = parent();
    while (current && !visited.has(current.graph.appID)) {
      visited.add(current.graph.appID);
      chain.unshift(current);
      const id: string | undefined = current.graph.parentAppID;
      current = id ? (nodes().find((n) => n.graph.appID === id) ?? null) : null;
    }
    return chain;
  });
  const link = (to: string) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    props.onNavigate(to);
  };
  const kindLabel = () =>
    graph().isMain ? "Main space" : graph().kind === "app" ? "App (owns spaces)" : "Space";
  const orgScoped = () => Boolean(props.companyId);
  const showKeys = () => props.room === "developer";
  /** Access, move and danger live in Admin for an organization's Space; personal spaces keep them here. */
  const showPeople = () => props.canManage && (props.room === "admin" || !orgScoped());
  /** Section ids in display order, so numbering stays contiguous whatever the room hides. */
  const sections = createMemo(() => {
    const list: string[] = [];
    if (props.canManage) list.push("identity");
    if (showKeys()) list.push("keys");
    if (showPeople()) list.push("access", "move", "danger");
    return list;
  });
  const number = (id: string) => String(sections().indexOf(id) + 1).padStart(2, "0");
  const developerHref = () => siblingConsoleURL("developer", `/dittos/${props.appID}#keys`);
  const adminHref = () =>
    siblingConsoleURL("admin", `/orgs/${props.companyId ?? ""}/dittos/${props.appID}#access`);

  return (
    <Show when={node()}>
      <div class="stack ditto-detail" data-app-id={props.appID}>
        <nav class="crumbs" aria-label="Breadcrumb">
          <a href={props.listHref} onClick={link(props.listHref)}>
            Spaces
          </a>
          <For each={ancestors()}>
            {(ancestor) => (
              <>
                <span aria-hidden="true">/</span>
                <a
                  href={props.hrefFor(ancestor.graph)}
                  onClick={link(props.hrefFor(ancestor.graph))}
                  class="ditto-name"
                >
                  {ancestor.graph.name || ancestor.graph.appID}
                </a>
              </>
            )}
          </For>
          <span aria-hidden="true">/</span>
          <span aria-current="page" class="ditto-name">
            {name()}
          </span>
        </nav>

        <header class="panel identity">
          <div class="panel-head">
            <div class="cluster" style={{ "min-width": "0", flex: "1" }}>
              <span class="avatar lg">
                <Database aria-hidden="true" />
              </span>
              <div class="stack-sm" style={{ "min-width": "0", gap: "4px" }}>
                <div class="cluster">
                  <h3 class="ditto-name truncate">{name()}</h3>
                  <Show when={graph().isMain}>
                    <Chip tone="ink">Main</Chip>
                  </Show>
                  <Show when={graph().kind === "app"}>
                    <Chip tone="coral">App</Chip>
                  </Show>
                  <Show when={graph().archived}>
                    <Chip tone="amber">Archived</Chip>
                  </Show>
                  <Show when={graph().role && graph().role !== "owner"}>
                    <RoleChip role={graph().role ?? ""} />
                  </Show>
                </div>
                <span class="cluster mono tiny muted" style={{ gap: "6px" }}>
                  {dittoAddress(props.owner, node()!)}
                  <CopyButton
                    value={dittoAddress(props.owner, node()!)}
                    label="address"
                    size="sm"
                  />
                </span>
              </div>
            </div>
          </div>
          <div class="panel-body">
            <dl class="kv">
              <dt>Kind</dt>
              <dd>{kindLabel()}</dd>
              <dt>Lives under</dt>
              <dd>
                <Show
                  when={parent()}
                  fallback={<span class="mono">@{props.owner || "you"} (root)</span>}
                >
                  {(p) => (
                    <a
                      class="ditto-name"
                      href={props.hrefFor(p().graph)}
                      onClick={link(props.hrefFor(p().graph))}
                    >
                      {p().graph.name || p().graph.appID}
                    </a>
                  )}
                </Show>
              </dd>
              <Show when={node()!.children.length > 0}>
                <dt>Owns</dt>
                <dd class="cluster" style={{ gap: "6px 14px" }}>
                  <For each={node()!.children}>
                    {(child) => (
                      <a
                        class="cluster ditto-name"
                        style={{ gap: "4px" }}
                        href={props.hrefFor(child.graph)}
                        onClick={link(props.hrefFor(child.graph))}
                      >
                        <CornerDownRight
                          aria-hidden="true"
                          style={{ width: "12px", height: "12px" }}
                        />
                        {child.graph.name || child.graph.appID}
                      </a>
                    )}
                  </For>
                </dd>
              </Show>
              <dt>App id</dt>
              <dd class="mono cluster" style={{ gap: "6px" }}>
                {graph().appID}
                <CopyButton value={graph().appID} label="app id" size="sm" />
              </dd>
              <Show when={graph().kgID}>
                <dt>Graph id</dt>
                <dd class="mono cluster" style={{ gap: "6px" }}>
                  {graph().kgID}
                  <CopyButton value={graph().kgID ?? ""} label="graph id" size="sm" />
                </dd>
              </Show>
            </dl>
          </div>
        </header>

        <Show when={props.room === "admin"}>
          <div class="room-link" data-testid="room-link-developer">
            <span class="avatar paper">
              <KeyRound aria-hidden="true" />
            </span>
            <span class="lead">
              <strong>Keys live in the Developer console</strong>
              <small>
                MCP keys scoped to this space, each with its own tool allowlist, are minted and
                revoked where the code is: developer.heyditto.ai.
              </small>
            </span>
            <PillLink href={developerHref()} target="_blank" rel="noopener">
              Open in Developer <ArrowUpRight aria-hidden="true" />
            </PillLink>
          </div>
        </Show>
        <Show when={props.room === "developer" && orgScoped()}>
          <div class="room-link" data-testid="room-link-admin">
            <span class="avatar paper">
              <Users aria-hidden="true" />
            </span>
            <span class="lead">
              <strong>People and access are managed in the Admin console</strong>
              <small>
                Grants, ownership moves, archiving and deletion for{" "}
                {props.companyName || "this organization"}'s spaces happen in admin.heyditto.ai,
                where the people directory lives.
              </small>
            </span>
            <PillLink href={adminHref()} target="_blank" rel="noopener">
              Open in Admin <ArrowUpRight aria-hidden="true" />
            </PillLink>
          </div>
        </Show>
        <Show when={props.canManage}>
          <Section
            number={number("identity")}
            title="Identity"
            description="The name people see and the handle used in share links and as the model bank name."
            id="identity"
          >
            <GraphSettingsPanel graph={graph()} onChanged={props.onChanged} />
          </Section>
        </Show>
        <Show when={showKeys()}>
          <Section
            number={number("keys")}
            title="Keys"
            description="MCP keys scoped to this space alone, each with its own tool allowlist."
            id="keys"
          >
            <GraphPanelBody
              graph={graph()}
              panel="keys"
              companies={props.companies}
              canManage={props.canManage}
              onChanged={props.onChanged}
            />
          </Section>
        </Show>
        <Show when={showPeople()}>
          <Section
            number={number("access")}
            title="Access"
            description="People and organizations granted this space directly, on top of what members inherit."
            id="access"
          >
            <GraphPanelBody
              graph={graph()}
              panel="access"
              companies={props.companies}
              canManage={props.canManage}
              onChanged={props.onChanged}
              companyId={props.companyId}
              companyName={props.companyName}
            />
          </Section>
          <Section
            number={number("move")}
            title="Move"
            description="Hand this space to another account or organization, or promote it to an app."
            id="move"
          >
            <GraphPanelBody
              graph={graph()}
              panel="transfer"
              companies={props.companies}
              canManage={props.canManage}
              allowPromote={props.allowPromote}
              onChanged={props.onChanged}
              companyId={props.companyId}
              companyName={props.companyName}
            />
          </Section>
          <Section
            number={number("danger")}
            title="Danger zone"
            description="Archiving hides the space without losing anything. Deleting removes its memories and keys for good."
            id="danger"
          >
            <GraphDangerZone
              graph={graph()}
              onChanged={props.onChanged}
              onDeleted={() => props.onNavigate(props.listHref)}
            />
          </Section>
        </Show>
      </div>
    </Show>
  );
}
