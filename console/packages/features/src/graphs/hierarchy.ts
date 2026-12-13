import type { AppResponse, CompanyGraph } from "@heyditto/api-client";
import type { GraphSummary } from "./GraphCard";

/** One Ditto in the hierarchy, with its owned children nested beneath it. */
export type DittoNode = {
  graph: GraphSummary;
  /** 0 for a top-level Ditto, 1 for a child of a top-level parent, and so on. */
  depth: number;
  /** Ancestor names, outermost first (`["Ditto"]` for `ditto/translation`). */
  crumbs: string[];
  /** Ancestor slugs, outermost first, used to compose the address. */
  slugs: string[];
  children: DittoNode[];
};

const byName = (a: GraphSummary, b: GraphSummary) =>
  (a.name || a.appID).localeCompare(b.name || b.appID, undefined, { sensitivity: "base" });

const leaf = (g: GraphSummary) => g.slug || g.appID;

/**
 * Groups a flat graph list into display order: the organization's main Ditto
 * first, then every parent that owns children (apps before plain groups, each
 * with its children nested), then standalone Spaces. Children whose parent is
 * not in the list are treated as top-level so nothing disappears.
 */
export function buildDittoTree(graphs: GraphSummary[]): DittoNode[] {
  const byId = new Map(graphs.map((g) => [g.appID, g]));
  const childrenOf = new Map<string, GraphSummary[]>();
  const roots: GraphSummary[] = [];
  for (const g of graphs) {
    const parent = g.parentAppID && g.parentAppID !== g.appID ? byId.get(g.parentAppID) : undefined;
    if (parent) {
      const list = childrenOf.get(parent.appID) ?? [];
      list.push(g);
      childrenOf.set(parent.appID, list);
    } else roots.push(g);
  }
  const build = (
    g: GraphSummary,
    depth: number,
    crumbs: string[],
    slugs: string[],
    seen: Set<string>,
  ): DittoNode => {
    seen.add(g.appID);
    const kids = (childrenOf.get(g.appID) ?? [])
      .filter((c) => !seen.has(c.appID))
      .sort(byName)
      .map((c) => build(c, depth + 1, [...crumbs, g.name || g.appID], [...slugs, leaf(g)], seen));
    return { graph: g, depth, crumbs, slugs, children: kids };
  };
  const seen = new Set<string>();
  const nodes = roots.sort(byName).map((g) => build(g, 0, [], [], seen));
  // A cyclic component has no root. Start at the repeated ancestor so
  // descendants remain attached even when listed before their parents.
  for (const graph of graphs) {
    if (seen.has(graph.appID)) continue;
    const chain = new Set<string>();
    let root = graph;
    while (root.parentAppID && !chain.has(root.appID)) {
      chain.add(root.appID);
      const parent = byId.get(root.parentAppID);
      if (!parent) break;
      root = parent;
    }
    nodes.push(build(root, 0, [], [], seen));
  }
  const main = nodes.filter((n) => n.graph.isMain);
  const parents = nodes.filter((n) => !n.graph.isMain && n.children.length > 0);
  const apps = parents.filter((n) => n.graph.kind === "app");
  const groups = parents.filter((n) => n.graph.kind !== "app");
  const standalone = nodes.filter((n) => !n.graph.isMain && n.children.length === 0);
  return [...main, ...apps, ...groups, ...standalone];
}

/** Depth-first flattening of the tree in display order. */
export function flattenDittoTree(nodes: DittoNode[]): DittoNode[] {
  const out: DittoNode[] = [];
  const walk = (list: DittoNode[]) => {
    for (const node of list) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

function matches(node: DittoNode, needle: string) {
  const g = node.graph;
  const hay = [g.name, g.slug ?? "", g.appID, g.path ?? "", ...node.crumbs, ...node.slugs]
    .join(" ")
    .toLowerCase();
  return hay.includes(needle);
}

/**
 * Filters the tree by a free-text query. A matching parent keeps its whole
 * subtree; a matching child keeps its ancestors for context.
 */
export function filterDittoTree(nodes: DittoNode[], query: string): DittoNode[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return nodes;
  const prune = (list: DittoNode[]): DittoNode[] =>
    list.flatMap((node) => {
      if (matches(node, needle)) return [node];
      const kids = prune(node.children);
      return kids.length > 0 ? [{ ...node, children: kids }] : [];
    });
  return prune(nodes);
}

/** Total number of Spaces in a tree, children included. */
export function countDittos(nodes: DittoNode[]): number {
  return flattenDittoTree(nodes).length;
}

/**
 * The `@owner/…` address of a Ditto. The main Ditto resolves to the bare owner
 * handle; company lists carry the backend's canonical `path`, otherwise the
 * address is composed from the ancestors' slugs.
 */
export function dittoAddress(owner: string, node: DittoNode): string {
  const at = owner ? `@${owner.replace(/^@/, "")}` : "";
  if (node.graph.isMain) return at || `@${leaf(node.graph)}`;
  const path = node.graph.path || [...node.slugs, leaf(node.graph)].join("/");
  return at ? `${at}/${path}` : path;
}

/** Breadcrumb segments for display: `["Ditto", "Translation"]`. */
export function dittoCrumbs(node: DittoNode): string[] {
  return [...node.crumbs, node.graph.name || node.graph.appID];
}

export type ParentOption = {
  appID: string;
  /** The parent's own name: `Translation`. */
  name: string;
  /** Breadcrumb label: `Ditto / Translation`. */
  label: string;
  /** Slug path a child address is built on: `ditto/translation`. */
  path: string;
  depth: number;
  kind: string;
};

/**
 * Spaces that can own a new child: anything the caller owns outright (a shared-in
 * Ditto cannot be a parent), not archived, and not the main Ditto — children of
 * the main Ditto resolve to the same address as top-level Spaces, so the org
 * root is offered instead.
 */
export function parentOptions(graphs: GraphSummary[]): ParentOption[] {
  return flattenDittoTree(buildDittoTree(graphs))
    .filter(
      (n) =>
        !n.graph.isMain &&
        !n.graph.archived &&
        (n.graph.role === undefined || n.graph.role === "" || n.graph.role === "owner"),
    )
    .map((n) => ({
      appID: n.graph.appID,
      name: n.graph.name || n.graph.appID,
      label: dittoCrumbs(n).join(" / "),
      path: n.graph.path || [...n.slugs, leaf(n.graph)].join("/"),
      depth: n.depth,
      kind: n.graph.kind,
    }));
}

/** Mirrors the backend's slugify for the address preview only; the server decides the final slug. */
export function previewSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export type CreateDittoInput = {
  name: string;
  /** Owning organization; omitted for a personal Ditto. */
  companyId?: string;
  /** Parent app or Ditto; omitted to create at the root. */
  parentAppID?: string;
};

/**
 * The `POST /api/v5/graphs` body. The backend infers the company from a
 * company-owned parent, but sending both lets it reject a parent from another
 * organization instead of silently re-homing the Ditto.
 */
export function createDittoPayload(input: CreateDittoInput) {
  const body: { name: string; companyId?: string; parentAppID?: string } = {
    name: input.name.trim(),
  };
  if (input.companyId) body.companyId = input.companyId;
  if (input.parentAppID && input.parentAppID !== ROOT_PARENT) body.parentAppID = input.parentAppID;
  return body;
}

/** Sentinel for "no parent" in the create dialog and `?create=` search param. */
export const ROOT_PARENT = "root";

/** `GraphSummary` rows for an organization's Spaces (`GET /api/v5/companies/{id}/graphs`). */
export function companyGraphSummaries(graphs: CompanyGraph[]): GraphSummary[] {
  return graphs.map((g) => ({
    appID: g.appID,
    name: g.name,
    slug: g.slug,
    kind: g.kind,
    parentAppID: g.parentGroupId || undefined,
    parentName: g.path && g.path !== g.name ? g.path : undefined,
    path: g.path || undefined,
    isMain: g.isMain,
    role: g.role,
    kgID: g.kgID,
  }));
}

/** `GraphSummary` rows for a person's Spaces (`GET /api/v5/graphs`); `handle` marks the main one. */
export function personalGraphSummaries(graphs: AppResponse[], handle: string): GraphSummary[] {
  return graphs.map((g) => ({
    appID: g.appID,
    name: g.name,
    slug: g.slug,
    kind: g.kind,
    parentAppID: g.parentAppID || undefined,
    isMain: handle !== "" && g.slug === handle,
    archived: g.archived,
  }));
}

/** The node for one Ditto inside its owner's tree, or null when it is not listed. */
export function findDittoNode(graphs: GraphSummary[], appID: string): DittoNode | null {
  return flattenDittoTree(buildDittoTree(graphs)).find((n) => n.graph.appID === appID) ?? null;
}
