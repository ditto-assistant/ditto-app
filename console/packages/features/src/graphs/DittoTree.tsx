import {
  ArrowRightLeft,
  ArrowUpRight,
  CornerDownRight,
  Database,
  FolderPlus,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Share2,
  X,
} from "lucide-solid";
import { createEffect, createMemo, createSignal, For, type JSX, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { Company } from "@heyditto/api-client";
import type { ConsoleRoom } from "@heyditto/console-core";
import {
  ActionMenu,
  Chip,
  Dialog,
  EmptyState,
  errorMessage,
  Field,
  IconButton,
  Input,
  type MenuAction,
  Pill,
  RoleChip,
  Select,
} from "@heyditto/console-ui";
import { type GraphPanel, GraphPanelBody, type GraphSummary } from "./GraphCard";
import {
  buildDittoTree,
  countDittos,
  dittoAddress,
  dittoCrumbs,
  type DittoNode,
  filterDittoTree,
  flattenDittoTree,
  type ParentOption,
  parentOptions,
  previewSlug,
  ROOT_PARENT,
} from "./hierarchy";

const PANEL_LABEL: Record<GraphPanel, string> = {
  keys: "Keys",
  access: "Access",
  transfer: "Move",
  settings: "Settings",
};

/**
 * The Spaces of one owner (an organization or a person) as a hierarchy: the
 * main space, then every app or Space that owns children with those children
 * nested beneath it, then standalone Spaces. Each row carries one actions menu;
 * the chosen panel opens inline under the row.
 */
export function DittoTree(props: {
  graphs: GraphSummary[];
  /** Handle owning these Spaces (organization slug or personal handle), without the `@`. */
  owner: string;
  companies: Company[];
  canManage: (graph: GraphSummary) => boolean;
  allowPromote?: boolean;
  onChanged: () => void;
  /** Present when the caller may create Spaces here; resolves once the space exists. */
  onCreate?: (input: { name: string; parentAppID?: string }) => Promise<unknown>;
  /** Why creation is unavailable right now (plan limit), shown as a tooltip. */
  createBlocked?: string;
  createHint?: string;
  emptyDescription: string;
  /** Pre-filled search text (from `?q=`). */
  initialQuery?: string;
  /** Opens the create dialog with this parent selected (`root` or an app id). */
  initialCreateParent?: string;
  /** Extra content between the toolbar and the list, e.g. a repair notice. */
  notice?: JSX.Element;
  /** Detail page for a space. When present, clicking a row's name opens it. */
  hrefFor?: (graph: GraphSummary) => string;
  /** Client-side navigation for row clicks (plain clicks only; modified clicks keep the href). */
  onOpen?: (graph: GraphSummary) => void;
  /** Admin hides Keys (they live in the Developer console). Defaults to developer. */
  room?: ConsoleRoom;
  /** Organization owning these Spaces, when any; scopes the people picker. */
  companyId?: string;
  companyName?: string;
}) {
  const [query, setQuery] = createSignal(props.initialQuery ?? "");
  const [creating, setCreating] = createSignal<string | null>(props.initialCreateParent ?? null);
  const tree = createMemo(() => buildDittoTree(props.graphs));
  const visible = createMemo(() => filterDittoTree(tree(), query()));
  const rows = createMemo(() => flattenDittoTree(visible()));
  const total = createMemo(() => countDittos(tree()));
  const parents = createMemo(() => parentOptions(props.graphs));
  const canCreate = () => Boolean(props.onCreate) && !props.createBlocked;

  return (
    <div class="stack">
      <div class="toolbar">
        <label class="search">
          <Search aria-hidden="true" />
          <Input
            type="search"
            value={query()}
            placeholder="Search Spaces"
            aria-label="Search Spaces"
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <span class="count">
          {query().trim()
            ? `${rows().length} of ${total()}`
            : `${total()} ${total() === 1 ? "Space" : "Spaces"}`}
        </span>
        <Show when={props.onCreate}>
          <Pill
            tone="dark"
            size="sm"
            disabled={Boolean(props.createBlocked)}
            title={props.createBlocked}
            onClick={() => setCreating(ROOT_PARENT)}
          >
            <Plus aria-hidden="true" /> New Space
          </Pill>
        </Show>
      </div>
      {props.notice}
      <Show
        when={total() > 0}
        fallback={
          <EmptyState
            title="No Spaces yet"
            description={props.emptyDescription}
            icon={<Database aria-hidden="true" />}
            action={
              <Show when={canCreate()}>
                <Pill tone="dark" size="sm" onClick={() => setCreating(ROOT_PARENT)}>
                  <Plus aria-hidden="true" /> New Space
                </Pill>
              </Show>
            }
          />
        }
      >
        <Show
          when={rows().length > 0}
          fallback={
            <EmptyState
              title={`No Spaces match “${query().trim()}”`}
              description="Try a name, a handle or part of a path like ditto/translation."
              icon={<Search aria-hidden="true" />}
              action={
                <Pill tone="paper" size="sm" onClick={() => setQuery("")}>
                  Clear search
                </Pill>
              }
            />
          }
        >
          <div class="rows" role="list" aria-label="Spaces">
            <For each={rows().map((node) => node.graph.appID)}>
              {(id) => {
                const node = () => rows().find((row) => row.graph.appID === id)!;
                return (
                  <DittoRow
                    room={props.room}
                    companyId={props.companyId}
                    companyName={props.companyName}
                    node={node()}
                    owner={props.owner}
                    companies={props.companies}
                    canManage={props.canManage(node().graph)}
                    allowPromote={props.allowPromote}
                    onChanged={props.onChanged}
                    href={props.hrefFor?.(node().graph)}
                    onOpen={props.onOpen ? () => props.onOpen?.(node().graph) : undefined}
                    onNewChild={
                      canCreate() &&
                      props.canManage(node().graph) &&
                      parents().some((p) => p.appID === node().graph.appID)
                        ? () => setCreating(node().graph.appID)
                        : undefined
                    }
                  />
                );
              }}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={props.onCreate}>
        {(onCreate) => (
          <CreateDittoDialog
            open={creating() !== null}
            parent={creating() ?? ROOT_PARENT}
            parents={parents()}
            owner={props.owner}
            hint={props.createHint}
            blocked={props.createBlocked}
            onClose={() => setCreating(null)}
            onCreate={onCreate()}
          />
        )}
      </Show>
    </div>
  );
}

function DittoRow(props: {
  node: DittoNode;
  owner: string;
  companies: Company[];
  canManage: boolean;
  allowPromote?: boolean;
  onChanged: () => void;
  onNewChild?: () => void;
  href?: string;
  onOpen?: () => void;
  room?: ConsoleRoom;
  companyId?: string;
  companyName?: string;
}) {
  const [panel, setPanel] = createSignal<GraphPanel | null>(null);
  const g = () => props.node.graph;
  const name = () => g().name || g().appID;
  const crumbs = () => dittoCrumbs(props.node);
  const toggle = (next: GraphPanel) => setPanel(panel() === next ? null : next);
  const open = (event: MouseEvent) => {
    if (!props.onOpen || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
      return;
    event.preventDefault();
    props.onOpen();
  };
  const items = createMemo<MenuAction[]>(() => {
    const list: MenuAction[] = [];
    if (props.href || props.onOpen) {
      list.push({
        label: "Open",
        icon: <ArrowUpRight aria-hidden="true" />,
        onSelect: () => {
          if (props.onOpen) props.onOpen();
          else if (props.href) window.location.assign(props.href);
        },
      });
    }
    if (props.room !== "admin") {
      list.push({
        label: "Keys",
        icon: <KeyRound aria-hidden="true" />,
        active: panel() === "keys",
        onSelect: () => toggle("keys"),
      });
    }
    list.push({
      label: "Access",
      icon: <Share2 aria-hidden="true" />,
      active: panel() === "access",
      disabled: !props.canManage,
      onSelect: () => toggle("access"),
    });
    if (props.canManage) {
      list.push(
        {
          label: "Move",
          icon: <ArrowRightLeft aria-hidden="true" />,
          active: panel() === "transfer",
          onSelect: () => toggle("transfer"),
        },
        {
          label: "Settings",
          icon: <Pencil aria-hidden="true" />,
          active: panel() === "settings",
          onSelect: () => toggle("settings"),
        },
      );
    }
    if (props.onNewChild) {
      const onNewChild = props.onNewChild;
      list.push({
        label: "New subspace",
        icon: <FolderPlus aria-hidden="true" />,
        separator: true,
        onSelect: onNewChild,
      });
    }
    return list;
  });
  return (
    <>
      <div
        class="row ditto"
        classList={{ open: panel() !== null, linked: Boolean(props.href) }}
        role="listitem"
        style={{ "--depth": String(props.node.depth) }}
        data-app-id={g().appID}
      >
        <Dynamic
          component={props.href ? "a" : "span"}
          class="open-link"
          classList={{ static: !props.href }}
          href={props.href}
          onClick={props.href ? open : undefined}
          aria-label={props.href ? `Open ${name()}` : undefined}
        >
          <span class="lead-icon">
            <Show when={props.node.depth > 0}>
              <span class="tree-branch" aria-hidden="true" />
            </Show>
            <span class="avatar">
              <Database aria-hidden="true" />
            </span>
          </span>
          <span class="lead">
            <span class="title">
              <strong class="ditto-name">{name()}</strong>
              <Show when={g().isMain}>
                <Chip tone="ink">Main</Chip>
              </Show>
              <Show when={g().kind === "app"}>
                <Chip tone="coral">App</Chip>
              </Show>
              <Show when={g().archived}>
                <Chip tone="amber">Archived</Chip>
              </Show>
              <Show when={g().role && g().role !== "owner"}>
                <RoleChip role={g().role ?? ""} />
              </Show>
            </span>
            <span class="addr" title={dittoAddress(props.owner, props.node)}>
              <Show
                when={props.node.depth > 0}
                fallback={<span>{dittoAddress(props.owner, props.node)}</span>}
              >
                <For each={crumbs()}>
                  {(crumb, index) => (
                    <>
                      <Show when={index() > 0}>
                        <span class="sep">/</span>
                      </Show>
                      <span
                        class="ditto-name"
                        classList={{ leaf: index() === crumbs().length - 1 }}
                      >
                        {crumb}
                      </span>
                    </>
                  )}
                </For>
              </Show>
            </span>
          </span>
        </Dynamic>
        <span class="trail">
          <Show when={props.node.children.length > 0}>
            <span class="meta">
              {props.node.children.length} {props.node.children.length === 1 ? "Space" : "Spaces"}
            </span>
          </Show>
          <ActionMenu label={`Actions for ${name()}`} items={items()} />
        </span>
      </div>
      <Show when={panel()}>
        {(open) => (
          <div class="row-detail" data-panel={open()}>
            <div class="detail-head">
              <span class="k">
                {PANEL_LABEL[open()]} · {name()}
              </span>
              <IconButton
                label={`Close ${PANEL_LABEL[open()]}`}
                size="sm"
                onClick={() => setPanel(null)}
              >
                <X aria-hidden="true" />
              </IconButton>
            </div>
            <GraphPanelBody
              graph={g()}
              panel={open()}
              companies={props.companies}
              canManage={props.canManage}
              allowPromote={props.allowPromote}
              onChanged={props.onChanged}
              companyId={props.companyId}
              companyName={props.companyName}
            />
          </div>
        )}
      </Show>
    </>
  );
}

/**
 * Names a new Space and picks where it lives: the owner's root or any Space
 * that can own children. Previews the resulting `@owner/parent/child` address.
 */
export function CreateDittoDialog(props: {
  open: boolean;
  parent: string;
  parents: ParentOption[];
  owner: string;
  hint?: string;
  blocked?: string;
  onClose: () => void;
  onCreate: (input: { name: string; parentAppID?: string }) => Promise<unknown>;
}) {
  const [name, setName] = createSignal("");
  const [parent, setParent] = createSignal(props.parent);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  createEffect(() => {
    if (props.open) {
      setParent(props.parent);
      setName("");
      setError("");
    }
  });
  const selected = () => props.parents.find((p) => p.appID === parent());
  const rootLabel = () => (props.owner ? `@${props.owner} (root)` : "Root");
  const address = () => {
    const slug = previewSlug(name()) || "new-space";
    const at = props.owner ? `@${props.owner}` : "";
    const chosen = selected();
    const path = chosen ? `${chosen.path}/${slug}` : slug;
    return at ? `${at}/${path}` : path;
  };
  const submit = async () => {
    if (props.blocked || name().trim().length < 2 || busy()) return;
    setBusy(true);
    setError("");
    try {
      await props.onCreate({
        name: name().trim(),
        parentAppID: parent() === ROOT_PARENT ? undefined : parent(),
      });
      props.onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title={
        <Show when={selected()} fallback="New Space">
          {(chosen) => (
            <>
              New subspace in <span class="ditto-name">{chosen().name}</span>
            </>
          )}
        </Show>
      }
      foot={
        <>
          <Pill tone="ghost" size="sm" onClick={props.onClose}>
            Cancel
          </Pill>
          <Pill
            tone="dark"
            size="sm"
            busy={busy()}
            disabled={name().trim().length < 2 || Boolean(props.blocked)}
            title={props.blocked}
            data-testid="create-ditto"
            onClick={() => void submit()}
          >
            <Plus aria-hidden="true" /> Create Space
          </Pill>
        </>
      }
    >
      <Field
        label="Name"
        hint={props.hint ?? "A shared knowledge space for a team, a project or an agent."}
      >
        <Input
          value={name()}
          placeholder="e.g. translation, support playbook"
          autofocus
          onInput={(event) => setName(event.currentTarget.value)}
          onKeyDown={(event) => event.key === "Enter" && void submit()}
        />
      </Field>
      <Field
        label="Lives under"
        hint="Subspaces are owned by their parent and inherit its place in the organization."
      >
        <Select
          value={parent()}
          onChange={(event) => setParent(event.currentTarget.value)}
          options={[
            { value: ROOT_PARENT, label: rootLabel() },
            ...props.parents.map((p) => ({
              value: p.appID,
              label: `${"  ".repeat(p.depth)}${p.depth > 0 ? "↳ " : ""}${p.label}${p.kind === "app" ? " (app)" : ""}`,
            })),
          ]}
        />
      </Field>
      <div class="address-preview" aria-live="polite" data-testid="address-preview">
        <span class="k">Address</span>
        <span class="cluster" style={{ gap: "6px" }}>
          <Show when={selected()}>
            <CornerDownRight aria-hidden="true" style={{ width: "13px", height: "13px" }} />
          </Show>
          <span>
            {address().slice(0, address().length - (previewSlug(name()) || "new-space").length)}
            <span class="ditto-name">{previewSlug(name()) || "new-space"}</span>
          </span>
        </span>
      </div>
      <Show when={error()}>
        <p class="inline-error" role="alert">
          {error()}
        </p>
      </Show>
    </Dialog>
  );
}
