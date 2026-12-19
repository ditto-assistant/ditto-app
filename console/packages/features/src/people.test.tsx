/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MembersPanel } from "./companies/PeoplePanels";
import { GraphPanelBody } from "./graphs/GraphCard";
import { PersonPicker, type PickedPerson } from "./people/PersonPicker";

const mocks = vi.hoisted(() => ({
  members: vi.fn(),
  invites: vi.fn(),
  resendInvite: vi.fn(),
  resendMemberInvite: vi.fn(),
  revokeInvite: vi.fn(),
  search: vi.fn(),
  shares: vi.fn(),
  share: vi.fn(),
  pendingTransfer: vi.fn(),
  cancelTransfer: vi.fn(),
  createTransfer: vi.fn(),
}));

// The confirm dialog renders through a portal host the shell mounts; here it
// resolves straight away so the panel's own wiring is what gets exercised.
vi.mock("@heyditto/console-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-ui")>();
  return {
    ...actual,
    confirm: (options: { onConfirm: () => unknown }) => void options.onConfirm(),
  };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    companyAPI: {
      ...actual.companyAPI,
      members: mocks.members,
      invites: mocks.invites,
      resendInvite: mocks.resendInvite,
      resendMemberInvite: mocks.resendMemberInvite,
      revokeInvite: mocks.revokeInvite,
    },
    userAPI: { ...actual.userAPI, search: mocks.search },
    graphAPI: {
      ...actual.graphAPI,
      shares: mocks.shares,
      share: mocks.share,
      pendingTransfer: mocks.pendingTransfer,
      cancelTransfer: mocks.cancelTransfer,
      createTransfer: mocks.createTransfer,
    },
  };
});

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "uid-pat" }) }) };
});

const ORG = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f0002";
const roster = [
  {
    id: "m1",
    userUid: "uid-pat",
    email: "pat@omni.test",
    name: "Pat Lee",
    handle: "pat",
    role: "owner",
    status: "active",
    createdAt: "",
  },
  {
    id: "m2",
    userUid: "uid-sam",
    email: "sam@omni.test",
    name: "Sam Rivera",
    handle: "sam",
    role: "admin",
    status: "active",
    createdAt: "",
  },
  {
    id: "m3",
    userUid: "uid-gone",
    email: "gone@omni.test",
    name: "Gone",
    handle: "gone",
    role: "member",
    status: "removed",
    createdAt: "",
  },
];
const samir = {
  uid: "uid-samir",
  handle: "samir",
  name: "Samir Haddad",
  email: "",
  external: true,
};

function wrap(ui: () => import("solid-js").JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(() => <QueryClientProvider client={client}>{ui()}</QueryClientProvider>);
}

function Harness(props: { onPick: (p: PickedPerson | null) => void }) {
  const [value, setValue] = createSignal("");
  return (
    <>
      <PersonPicker
        label="Email or @handle"
        value={value()}
        onInput={setValue}
        onPick={props.onPick}
        companyId={ORG}
        companyName="Omni Aura"
      />
      <output data-testid="value">{value()}</output>
    </>
  );
}

describe("PersonPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.members.mockResolvedValue(roster);
    mocks.search.mockResolvedValue([]);
  });
  afterEach(() => cleanup());

  it("suggests directory members locally, then marks global hits External", async () => {
    mocks.search.mockResolvedValue([
      {
        uid: "uid-sam",
        handle: "sam",
        name: "Sam Rivera",
        email: "sam@omni.test",
        external: false,
      },
      samir,
    ]);
    const onPick = vi.fn();
    wrap(() => <Harness onPick={onPick} />);
    await waitFor(() => expect(mocks.members).toHaveBeenCalledWith(ORG, { limit: 2000 }));
    const input = screen.getByRole("combobox", { name: "Email or @handle" });
    fireEvent.focus(input);
    fireEvent.input(input, { target: { value: "sa" } });
    // The directory answers from the members query (or the IndexedDB snapshot)
    // without waiting for the global search: Sam is a member, removed people never show.
    const sam = await screen.findByRole("option", { name: /Sam Rivera/ });
    expect(sam.textContent).toMatch(/admin/i);
    const listbox = screen.getByRole("listbox");
    expect(screen.queryByText(/Gone/)).toBeNull();
    // The global search lands after the debounce, deduped against the directory.
    await waitFor(() =>
      expect(mocks.search).toHaveBeenCalledWith("sa", { companyId: ORG, limit: 8 }),
    );
    const outside = await screen.findByRole("option", { name: /Samir Haddad/ });
    expect(outside.getAttribute("data-external")).toBe("true");
    expect(outside.textContent).toMatch(/External/);
    expect(listbox.querySelectorAll('[role="option"]')).toHaveLength(2);
    // Members sort first regardless of which list found them.
    expect(listbox.querySelector('[role="option"]')?.getAttribute("data-uid")).toBe("uid-sam");

    fireEvent.click(outside);
    expect(screen.getByTestId("value").textContent).toBe("@samir");
    expect(onPick).toHaveBeenLastCalledWith(
      expect.objectContaining({ uid: "uid-samir", external: true }),
    );
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("supports keyboard selection and clears the pick when the text changes", async () => {
    const onPick = vi.fn();
    wrap(() => <Harness onPick={onPick} />);
    await waitFor(() => expect(mocks.members).toHaveBeenCalled());
    const input = screen.getByRole("combobox", { name: "Email or @handle" });
    fireEvent.focus(input);
    fireEvent.input(input, { target: { value: "@pa" } });
    await screen.findByRole("option", { name: /Pat Lee/ });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("value").textContent).toBe("@pat");
    expect(onPick).toHaveBeenLastCalledWith(
      expect.objectContaining({ uid: "uid-pat", external: false }),
    );
    fireEvent.input(input, { target: { value: "@patx" } });
    expect(onPick).toHaveBeenLastCalledWith(null);
  });
});

describe("Access panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.members.mockResolvedValue(roster);
    mocks.search.mockResolvedValue([samir]);
    mocks.shares.mockResolvedValue([
      {
        id: "acl-1",
        subjectType: "user",
        subjectId: "uid-sam",
        role: "editor",
        subjectEmail: "sam@omni.test",
        subjectUsername: "sam",
        subjectName: "Sam Rivera",
      },
      {
        id: "acl-2",
        subjectType: "user",
        subjectId: "uid-brian",
        role: "editor",
        subjectEmail: "brian@else.io",
        subjectUsername: "brian",
        subjectName: "",
      },
      {
        id: "acl-3",
        subjectType: "company",
        subjectId: ORG,
        role: "owner",
        subjectEmail: "",
        subjectUsername: "omniaura",
        subjectName: "Omni Aura",
      },
    ]);
    mocks.share.mockResolvedValue({});
  });
  afterEach(() => cleanup());

  it("marks outside grantees External, warns on an external pick and grants by uid", async () => {
    wrap(() => (
      <GraphPanelBody
        graph={{ appID: "ditto-social", name: "Social", kind: "graph", role: "owner" }}
        panel="access"
        companies={[]}
        canManage
        onChanged={() => undefined}
        companyId={ORG}
        companyName="Omni Aura"
      />
    ));
    await waitFor(() => expect(mocks.members).toHaveBeenCalled());
    const rows = await screen.findAllByText(/External/);
    // Exactly one grantee chip: Brian is outside Omni Aura, Sam and the org are not.
    expect(rows.filter((el) => el.classList.contains("chip"))).toHaveLength(1);
    expect(screen.getByText("brian@else.io").closest(".row")?.textContent).toMatch(/External/);
    expect(screen.getByText("Sam Rivera").closest(".row")?.textContent).not.toMatch(/External/);

    const input = screen.getByRole("combobox", { name: "Email or @handle" });
    fireEvent.focus(input);
    fireEvent.input(input, { target: { value: "sami" } });
    const option = await screen.findByRole("option", { name: /Samir Haddad/ });
    fireEvent.click(option);
    expect(screen.getByRole("status").textContent).toMatch(/outside Omni Aura/);
    fireEvent.click(screen.getByRole("button", { name: /Grant/ }));
    await waitFor(() =>
      expect(mocks.share).toHaveBeenCalledWith("ditto-social", {
        userUid: "uid-samir",
        role: "viewer",
      }),
    );
  });
});

describe("Move panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.members.mockResolvedValue(roster);
    mocks.search.mockResolvedValue([]);
    mocks.cancelTransfer.mockResolvedValue({ ok: true });
  });
  afterEach(() => cleanup());

  const graph = { appID: "ditto-social", name: "Social", kind: "graph", role: "owner" };

  it("shows nothing to cancel when no transfer is pending", async () => {
    mocks.pendingTransfer.mockResolvedValue(null);
    wrap(() => (
      <GraphPanelBody
        graph={graph}
        panel="transfer"
        companies={[]}
        canManage
        onChanged={() => undefined}
        companyId={ORG}
      />
    ));
    await waitFor(() => expect(mocks.pendingTransfer).toHaveBeenCalledWith("ditto-social"));
    expect(screen.queryByText(/Offered a transfer already/)).toBeNull();
    expect(screen.queryByTestId("pending-transfer")).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel transfer/ })).toBeNull();
  });

  it("renders the pending transfer as a cancellable item", async () => {
    mocks.pendingTransfer.mockResolvedValue({
      transferId: 7001,
      appID: "ditto-social",
      targetType: "user",
      targetUsername: "brian",
      targetEmail: "brian@else.io",
      companyName: "",
      companySlug: "",
      createdAt: "2026-09-01T00:00:00Z",
      expiresAt: "2026-09-08T00:00:00Z",
    });
    const onChanged = vi.fn();
    wrap(() => (
      <GraphPanelBody
        graph={graph}
        panel="transfer"
        companies={[]}
        canManage
        onChanged={onChanged}
        companyId={ORG}
      />
    ));
    const item = await screen.findByTestId("pending-transfer");
    expect(item.textContent).toMatch(/Pending transfer to @brian/);
    expect(item.textContent).toMatch(/brian@else.io/);
    fireEvent.click(screen.getByRole("button", { name: /Cancel transfer/ }));
    await waitFor(() => expect(mocks.cancelTransfer).toHaveBeenCalledWith("ditto-social"));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

describe("Members panel", () => {
  const company = {
    id: ORG,
    slug: "omni-aura",
    name: "Omni Aura",
    description: "",
    createdAt: "",
    kind: "company" as const,
    mainKgID: "",
    role: "owner" as const,
    toolApprovalExpiryMinutes: 0,
  };
  const pending = {
    id: "inv-1",
    email: "newbie@omni.test",
    role: "member" as const,
    status: "pending",
    expiresAt: "2026-10-01T00:00:00Z",
    acceptURL: "",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.members.mockResolvedValue(roster);
    mocks.invites.mockResolvedValue([pending]);
  });
  afterEach(() => cleanup());

  it("explains that every recipient gets an email and must accept", async () => {
    wrap(() => <MembersPanel company={company} currentUserEmail="pat@omni.test" />);

    expect(
      screen.getByRole("textbox", { name: "Email address" }).getAttribute("aria-describedby"),
    ).toBe("member-invite-help");
    expect(screen.getByText(/Everyone receives an invite email/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "Send invite" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByText(/added right away/)).toBeNull();
  });

  it("resends a pending invite and surfaces the fresh link", async () => {
    mocks.resendInvite.mockResolvedValue({
      ...pending,
      acceptURL: "https://app.heyditto.ai/companies/accept/fresh-token",
    });
    wrap(() => <MembersPanel company={company} currentUserEmail="pat@omni.test" />);
    const resend = await screen.findByRole("button", {
      name: "Resend invite to newbie@omni.test",
    });
    fireEvent.click(resend);
    await waitFor(() => expect(mocks.resendInvite).toHaveBeenCalledWith(ORG, "inv-1"));
    // Resending replaces the link, so the only working one has to be shown.
    await screen.findByText("https://app.heyditto.ai/companies/accept/fresh-token");
    expect(mocks.revokeInvite).not.toHaveBeenCalled();
  });

  it("resends the membership invitation of an existing user, and only theirs", async () => {
    mocks.members.mockResolvedValue([
      ...roster,
      {
        id: "m4",
        userUid: "uid-dana",
        email: "dana@omni.test",
        name: "",
        handle: "",
        role: "member",
        status: "invited",
        createdAt: "",
      },
    ]);
    mocks.resendMemberInvite.mockResolvedValue(undefined);
    wrap(() => <MembersPanel company={company} currentUserEmail="pat@omni.test" />);
    await screen.findByText("Pat Lee");
    // Active members have accepted already: nothing to resend to them.
    expect(screen.getAllByTestId("resend-member-invite")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Resend invite to dana@omni.test" }));
    await waitFor(() => expect(mocks.resendMemberInvite).toHaveBeenCalledWith(ORG, "m4"));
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
