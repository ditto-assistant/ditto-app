/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DittoDetail } from "./graphs/DittoDetail";
import { CompanyDittos } from "./graphs/DittosPanels";
import type { GraphSummary } from "./graphs/GraphCard";
import {
  buildDittoTree,
  companyGraphSummaries,
  createDittoPayload,
  dittoAddress,
  dittoCrumbs,
  filterDittoTree,
  flattenDittoTree,
  parentOptions,
  ROOT_PARENT,
} from "./graphs/hierarchy";

const mocks = vi.hoisted(() => ({
  listForCompany: vi.fn(),
  create: vi.fn(),
  keys: vi.fn(),
  shares: vi.fn(),
  mcpTools: vi.fn(),
  incomingTransfers: vi.fn(),
  pendingTransfer: vi.fn(),
  members: vi.fn(),
  search: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    graphAPI: {
      ...actual.graphAPI,
      listForCompany: mocks.listForCompany,
      create: mocks.create,
      keys: mocks.keys,
      shares: mocks.shares,
      mcpTools: mocks.mcpTools,
      incomingTransfers: mocks.incomingTransfers,
      pendingTransfer: mocks.pendingTransfer,
    },
    companyAPI: { ...actual.companyAPI, members: mocks.members },
    userAPI: { ...actual.userAPI, search: mocks.search },
  };
});

const ORG = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";

const graphs: GraphSummary[] = [
  {
    appID: "support-77",
    name: "Support playbook",
    slug: "support-playbook",
    kind: "graph",
    role: "owner",
  },
  { appID: "ditto-core", name: "Ditto", slug: "ditto", kind: "app", role: "owner" },
  {
    appID: "ditto-translation",
    name: "Translation",
    slug: "translation",
    kind: "graph",
    parentAppID: "ditto-core",
    path: "ditto/translation",
    role: "owner",
  },
  {
    appID: "ditto-social",
    name: "Social",
    slug: "social",
    kind: "graph",
    parentAppID: "ditto-core",
    path: "ditto/social",
    role: "owner",
  },
  {
    appID: "omni-main",
    name: "Omni Aura",
    slug: "omniaura",
    kind: "graph",
    isMain: true,
    role: "owner",
  },
  { appID: "acme-shared", name: "Acme FAQ", slug: "acme-faq", kind: "graph", role: "editor" },
  {
    appID: "old-archive",
    name: "Old notes",
    slug: "old-notes",
    kind: "graph",
    archived: true,
    role: "owner",
  },
  {
    appID: "orphan",
    name: "Orphan",
    slug: "orphan",
    kind: "graph",
    parentAppID: "missing-parent",
    role: "owner",
  },
];

describe("buildDittoTree", () => {
  it("keeps cyclic parents and their descendants visible exactly once", () => {
    const graph = graphs[0]!;
    const tree = buildDittoTree([
      { ...graph, appID: "leaf", parentAppID: "a" },
      { ...graph, appID: "a", parentAppID: "b" },
      { ...graph, appID: "b", parentAppID: "a" },
    ]);
    expect(
      flattenDittoTree(tree)
        .map((node) => node.graph.appID)
        .sort(),
    ).toEqual(["a", "b", "leaf"]);
  });

  it("orders main first, then parents with nested children, then standalone", () => {
    const tree = buildDittoTree(graphs);
    expect(tree.map((n) => n.graph.appID)).toEqual([
      "omni-main",
      "ditto-core",
      "acme-shared",
      "old-archive",
      "orphan",
      "support-77",
    ]);
    const ditto = tree[1]!;
    expect(ditto.children.map((n) => n.graph.name)).toEqual(["Social", "Translation"]);
    expect(ditto.children[0]!.depth).toBe(1);
    expect(dittoCrumbs(ditto.children[1]!)).toEqual(["Ditto", "Translation"]);
  });

  it("keeps a child whose parent is missing as a top-level row", () => {
    const flat = flattenDittoTree(buildDittoTree(graphs));
    expect(flat.find((n) => n.graph.appID === "orphan")?.depth).toBe(0);
    expect(flat).toHaveLength(graphs.length);
  });

  it("composes @owner addresses from the backend path or the slug chain", () => {
    const flat = flattenDittoTree(buildDittoTree(graphs));
    const by = (id: string) => flat.find((n) => n.graph.appID === id)!;
    expect(dittoAddress("omniaura", by("omni-main"))).toBe("@omniaura");
    expect(dittoAddress("omniaura", by("ditto-translation"))).toBe("@omniaura/ditto/translation");
    expect(dittoAddress("omniaura", by("support-77"))).toBe("@omniaura/support-playbook");
    // No backend path: fall back to the ancestor slugs.
    const personal = buildDittoTree([
      { appID: "app-1", name: "App", slug: "app", kind: "app" },
      { appID: "kid", name: "Kid", slug: "kid", kind: "graph", parentAppID: "app-1" },
    ]);
    expect(dittoAddress("pat", personal[0]!.children[0]!)).toBe("@pat/app/kid");
  });
});

describe("filterDittoTree", () => {
  const tree = buildDittoTree(graphs);
  it("keeps the parent for context when only a child matches", () => {
    const rows = flattenDittoTree(filterDittoTree(tree, "transl"));
    expect(rows.map((n) => n.graph.appID)).toEqual(["ditto-core", "ditto-translation"]);
  });
  it("keeps the whole subtree when the parent matches", () => {
    const rows = flattenDittoTree(filterDittoTree(tree, "ditto"));
    expect(rows.map((n) => n.graph.appID)).toEqual([
      "ditto-core",
      "ditto-social",
      "ditto-translation",
    ]);
  });
  it("matches the slug path", () => {
    const rows = flattenDittoTree(filterDittoTree(tree, "ditto/soc"));
    expect(rows.map((n) => n.graph.appID)).toEqual(["ditto-core", "ditto-social"]);
  });
  it("returns everything for a blank query", () => {
    expect(filterDittoTree(tree, "  ")).toBe(tree);
  });
});

describe("parentOptions", () => {
  it("offers owned, unarchived, non-main Spaces with breadcrumb labels", () => {
    const options = parentOptions(graphs);
    expect(options.map((o) => o.label)).toEqual([
      "Ditto",
      "Ditto / Social",
      "Ditto / Translation",
      "Orphan",
      "Support playbook",
    ]);
    expect(options.find((o) => o.appID === "ditto-translation")?.path).toBe("ditto/translation");
    expect(options.some((o) => o.appID === "omni-main")).toBe(false);
    expect(options.some((o) => o.appID === "acme-shared")).toBe(false);
    expect(options.some((o) => o.appID === "old-archive")).toBe(false);
  });
});

describe("createDittoPayload", () => {
  it("sends the parent app id alongside the company", () => {
    expect(
      createDittoPayload({ name: " Translation ", companyId: ORG, parentAppID: "ditto-core" }),
    ).toEqual({
      name: "Translation",
      companyId: ORG,
      parentAppID: "ditto-core",
    });
  });
  it("omits the parent for the root and the company for personal Spaces", () => {
    expect(createDittoPayload({ name: "Notes", companyId: ORG, parentAppID: ROOT_PARENT })).toEqual(
      {
        name: "Notes",
        companyId: ORG,
      },
    );
    expect(createDittoPayload({ name: "Notes" })).toEqual({ name: "Notes" });
  });
});

function wrap(ui: () => import("solid-js").JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(() => <QueryClientProvider client={client}>{ui()}</QueryClientProvider>);
}

const company = {
  id: ORG,
  name: "Omni Aura",
  slug: "omniaura",
  kind: "team",
  role: "owner",
  memberCount: 3,
  createdAt: "2026-01-01T00:00:00Z",
} as never;

const companyGraphs = [
  {
    appID: "omni-main",
    kgID: "app_omni-main_u",
    name: "Omni Aura",
    kind: "graph",
    role: "owner",
    slug: "omniaura",
    path: "",
    parentGroupId: "",
    isMain: true,
  },
  {
    appID: "ditto-core",
    kgID: "app_ditto-core_u",
    name: "Ditto",
    kind: "app",
    role: "owner",
    slug: "ditto",
    path: "ditto",
    parentGroupId: "",
    isMain: false,
  },
  {
    appID: "ditto-social",
    kgID: "app_ditto-social_u",
    name: "Social",
    kind: "graph",
    role: "owner",
    slug: "social",
    path: "ditto/social",
    parentGroupId: "ditto-core",
    isMain: false,
  },
  {
    appID: "support-77",
    kgID: "app_support-77_u",
    name: "Support playbook",
    kind: "graph",
    role: "owner",
    slug: "support-playbook",
    path: "support-playbook",
    parentGroupId: "",
    isMain: false,
  },
];

describe("CompanyDittos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listForCompany.mockResolvedValue(companyGraphs);
  });
  afterEach(() => cleanup());

  it("renders the hierarchy with a single actions menu per row", async () => {
    wrap(() => <CompanyDittos company={company} companies={[company]} canManage />);
    await screen.findByText("Support playbook");
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("data-app-id"))).toEqual([
      "omni-main",
      "ditto-core",
      "ditto-social",
      "support-77",
    ]);
    expect(rows[2]!.style.getPropertyValue("--depth")).toBe("1");
    expect(screen.getByText("Main")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Actions for / })).toHaveLength(4);
    expect(screen.getByTitle("@omniaura/ditto/social")).toBeTruthy();
  });

  it("links each row to its detail page and opens it on a plain click", async () => {
    const onOpen = vi.fn();
    wrap(() => (
      <CompanyDittos
        company={company}
        companies={[company]}
        canManage
        hrefFor={(g) => `/orgs/${ORG}/dittos/${g.appID}`}
        onOpen={onOpen}
      />
    ));
    await screen.findByText("Support playbook");
    const social = screen.getByRole("link", { name: "Open Social" }) as HTMLAnchorElement;
    expect(social.getAttribute("href")).toBe(`/orgs/${ORG}/dittos/ditto-social`);
    expect(social.querySelector(".title .ditto-name")?.textContent).toBe("Social");
    fireEvent.click(social, { metaKey: true });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(social);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ appID: "ditto-social" }));
    // The actions menu still works and gains an Open item.
    fireEvent.click(screen.getByRole("button", { name: "Actions for Social" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("filters by path and shows a no-match state", async () => {
    wrap(() => <CompanyDittos company={company} companies={[company]} canManage />);
    await screen.findByText("Support playbook");
    const search = screen.getByRole("searchbox", { name: "Search Spaces" });
    fireEvent.input(search, { target: { value: "social" } });
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    fireEvent.input(search, { target: { value: "zzz" } });
    await screen.findByText("No Spaces match “zzz”");
  });

  it("creates a sub-Ditto under the chosen parent with the company id", async () => {
    mocks.create.mockResolvedValue({ appID: "new", name: "Translation" });
    wrap(() => <CompanyDittos company={company} companies={[company]} canManage />);
    await screen.findByText("Support playbook");
    fireEvent.click(screen.getByRole("button", { name: "Actions for Ditto" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New subspace" }));
    const parent = (await screen.findByLabelText("Lives under", {
      exact: false,
    })) as HTMLSelectElement;
    expect(parent.value).toBe("ditto-core");
    expect(Array.from(parent.options).map((o) => o.value)).toEqual([
      ROOT_PARENT,
      "ditto-core",
      "ditto-social",
      "support-77",
    ]);
    fireEvent.input(screen.getByLabelText("Name", { exact: false }), {
      target: { value: "Translation" },
    });
    expect(screen.getByTestId("address-preview").textContent).toContain(
      "@omniaura/ditto/translation",
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Space" }));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith({
        name: "Translation",
        companyId: ORG,
        parentAppID: "ditto-core",
      }),
    );
  });

  it("creates at the organization root from the toolbar", async () => {
    mocks.create.mockResolvedValue({ appID: "new", name: "Notes" });
    wrap(() => <CompanyDittos company={company} companies={[company]} canManage />);
    await screen.findByText("Support playbook");
    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    const parent = (await screen.findByLabelText("Lives under", {
      exact: false,
    })) as HTMLSelectElement;
    expect(parent.value).toBe(ROOT_PARENT);
    fireEvent.input(screen.getByLabelText("Name", { exact: false }), {
      target: { value: "Notes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Space" }));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith({ name: "Notes", companyId: ORG }),
    );
  });

  it("opens the create dialog on the requested parent from the route", async () => {
    wrap(() => (
      <CompanyDittos
        company={company}
        companies={[company]}
        canManage
        initialCreateParent="ditto-core"
        initialQuery="sup"
      />
    ));
    const parent = (await screen.findByLabelText("Lives under", {
      exact: false,
    })) as HTMLSelectElement;
    expect(parent.value).toBe("ditto-core");
    const heading = screen.getByRole("heading", { name: "New subspace in Ditto" });
    expect(heading.querySelector(".ditto-name")?.textContent).toBe("Ditto");
    expect((screen.getByLabelText("Name", { exact: false }) as HTMLInputElement).placeholder).toBe(
      "e.g. translation, support playbook",
    );
    expect(
      (screen.getByRole("searchbox", { name: "Search Spaces" }) as HTMLInputElement).value,
    ).toBe("sup");
  });
});

describe("DittoDetail", () => {
  const summaries = companyGraphSummaries(companyGraphs as never);
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.keys.mockResolvedValue([]);
    mocks.shares.mockResolvedValue([]);
    mocks.mcpTools.mockResolvedValue([]);
    mocks.incomingTransfers.mockResolvedValue([]);
    mocks.pendingTransfer.mockResolvedValue(null);
    mocks.members.mockResolvedValue([]);
    mocks.search.mockResolvedValue([]);
  });
  afterEach(() => cleanup());

  const headings = () =>
    screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent?.replace(/^\d+/, "").trim());

  it("in Admin shows identity, hierarchy links, people sections and points at Developer for keys", async () => {
    const onNavigate = vi.fn();
    wrap(() => (
      <DittoDetail
        room="admin"
        appID="ditto-social"
        graphs={summaries}
        owner="omniaura"
        companies={[company]}
        companyId={ORG}
        companyName="Omni Aura"
        canManage
        onChanged={() => undefined}
        listHref={`/orgs/${ORG}/dittos`}
        hrefFor={(g) => `/orgs/${ORG}/dittos/${g.appID}`}
        onNavigate={onNavigate}
      />
    ));
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs.textContent?.replace(/\s+/g, "")).toBe("Spaces/Ditto/Social");
    expect(crumbs.querySelector('[aria-current="page"]')?.classList.contains("ditto-name")).toBe(
      true,
    );
    expect(screen.getByRole("heading", { level: 3, name: "Social" }).classList).toContain(
      "ditto-name",
    );
    expect(screen.getByText("@omniaura/ditto/social")).toBeTruthy();
    // "Lives under" links to the parent's page and navigates client-side.
    const parents = screen.getAllByRole("link", { name: "Ditto" }) as HTMLAnchorElement[];
    // Once in the breadcrumb, once under "Lives under".
    expect(parents).toHaveLength(2);
    const parent = parents[1]!;
    expect(parent.getAttribute("href")).toBe(`/orgs/${ORG}/dittos/ditto-core`);
    fireEvent.click(parent);
    expect(onNavigate).toHaveBeenCalledWith(`/orgs/${ORG}/dittos/ditto-core`);
    expect(headings()).toEqual(["Identity", "Access", "Move", "Danger zone"]);
    expect(mocks.keys).not.toHaveBeenCalled();
    const link = screen.getByTestId("room-link-developer").querySelector("a")!;
    expect(link.getAttribute("href")).toMatch(/\/dittos\/ditto-social#keys$/);
    expect(screen.getByRole("button", { name: /Delete/ })).toBeTruthy();
    // The blind "Cancel the pending transfer" link is gone; nothing is pending.
    await waitFor(() => expect(mocks.pendingTransfer).toHaveBeenCalledWith("ditto-social"));
    expect(screen.queryByText(/Offered a transfer already/)).toBeNull();
    expect(screen.queryByTestId("pending-transfer")).toBeNull();
  });

  it("in Developer shows identity and keys for an organization's Ditto and points at Admin", async () => {
    wrap(() => (
      <DittoDetail
        room="developer"
        appID="ditto-social"
        graphs={summaries}
        owner="omniaura"
        companies={[company]}
        companyId={ORG}
        companyName="Omni Aura"
        canManage
        onChanged={() => undefined}
        listHref="/dittos"
        hrefFor={(g) => `/dittos/${g.appID}`}
        onNavigate={() => undefined}
      />
    ));
    expect(headings()).toEqual(["Identity", "Keys"]);
    await waitFor(() => expect(mocks.keys).toHaveBeenCalledWith("ditto-social"));
    const link = screen.getByTestId("room-link-admin").querySelector("a")!;
    expect(link.getAttribute("href")).toMatch(
      new RegExp(`/orgs/${ORG}/dittos/ditto-social#access$`),
    );
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
  });

  it("in Developer keeps every section for a personal Ditto", () => {
    wrap(() => (
      <DittoDetail
        room="developer"
        appID="ditto-social"
        graphs={summaries}
        owner="pat"
        companies={[]}
        canManage
        allowPromote
        onChanged={() => undefined}
        listHref="/dittos"
        hrefFor={(g) => `/dittos/${g.appID}`}
        onNavigate={() => undefined}
      />
    ));
    expect(headings()).toEqual(["Identity", "Keys", "Access", "Move", "Danger zone"]);
    expect(screen.queryByTestId("room-link-admin")).toBeNull();
    expect(screen.queryByTestId("room-link-developer")).toBeNull();
  });

  it("lists owned children on a parent and hides management for viewers", () => {
    wrap(() => (
      <DittoDetail
        room="developer"
        appID="ditto-core"
        graphs={summaries.map((g) => ({ ...g, role: "viewer" }))}
        owner="omniaura"
        companies={[company]}
        companyId={ORG}
        canManage={false}
        onChanged={() => undefined}
        listHref={`/orgs/${ORG}/dittos`}
        hrefFor={(g) => `/orgs/${ORG}/dittos/${g.appID}`}
        onNavigate={() => undefined}
      />
    ));
    expect(screen.getByRole("link", { name: "Social" }).getAttribute("href")).toBe(
      `/orgs/${ORG}/dittos/ditto-social`,
    );
    expect(screen.getByText("App (owns spaces)")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: /Keys/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: /Danger zone/ })).toBeNull();
    expect(screen.queryByRole("heading", { level: 2, name: /Identity/ })).toBeNull();
  });
});

vi.mock("@heyditto/console-core", async (original) => {
  const actual = await original<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    useAuth: () => ({
      user: () => ({ userID: "uid-pat", email: "pat@example.test", emailVerified: true }),
    }),
  };
});
