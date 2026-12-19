/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EndpointAccessResponse, InferenceEndpoint } from "@heyditto/api-client";
import { EndpointAccess } from "./endpoints/EndpointAccess";
import { canMintKeys } from "./endpoints/EndpointsPanels";

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  setAccessPolicy: vi.fn(),
  grantAccess: vi.fn(),
  revokeAccess: vi.fn(),
  search: vi.fn(),
  members: vi.fn(),
}));

// The people picker reads the signed-in account for its directory cache scope,
// and useAuth throws outside the shell's AuthProvider (console-core#48).
vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return { ...actual, useAuth: () => ({ user: () => ({ userID: "uid-pat" }) }) };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    inferenceAPI: {
      ...actual.inferenceAPI,
      access: mocks.access,
      setAccessPolicy: mocks.setAccessPolicy,
      grantAccess: mocks.grantAccess,
      revokeAccess: mocks.revokeAccess,
    },
    userAPI: { ...actual.userAPI, search: mocks.search },
    companyAPI: { ...actual.companyAPI, members: mocks.members },
  };
});

const endpoint = {
  id: "endpoint-1",
  companyId: "org-1",
  slug: "team",
  name: "Team",
  accessPolicy: { useKeys: "members", mintKeys: "members", manage: "managers", selected: 0 },
  access: { level: "manage", use: true, mint: true, manage: true },
} as InferenceEndpoint;

const response = (over: Partial<EndpointAccessResponse> = {}): EndpointAccessResponse => ({
  companyId: "org-1",
  policy: { useKeys: "selected", mintKeys: "members", manage: "managers", selected: 1 },
  members: [
    {
      memberUid: "uid-alex",
      email: "alex@omni.test",
      name: "Alex Kim",
      handle: "alexk",
      role: "member",
      access: "mint",
      grantedByUid: "uid-pat",
      createdAt: "2026-09-01T00:00:00Z",
      updatedAt: "2026-09-01T00:00:00Z",
    },
  ],
  access: { level: "manage", use: true, mint: true, manage: true },
  canManage: true,
  ...over,
});

function renderAccess(canManage = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(() => (
    <QueryClientProvider client={client}>
      <EndpointAccess endpoint={endpoint} companyName="Omni Aura" canManage={canManage} />
    </QueryClientProvider>
  ));
}

describe("EndpointAccess", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.members.mockResolvedValue([]);
    mocks.search.mockResolvedValue([]);
    mocks.access.mockResolvedValue(response());
    mocks.setAccessPolicy.mockResolvedValue(response());
    mocks.grantAccess.mockResolvedValue(response());
    mocks.revokeAccess.mockResolvedValue(response({ members: [], policy: response().policy }));
  });
  afterEach(() => cleanup());

  it("shows the audiences and the people named on the endpoint", async () => {
    renderAccess();
    expect(await screen.findByText("Alex Kim")).toBeTruthy();
    expect(mocks.access).toHaveBeenCalledWith("endpoint-1");
    const use = screen.getByRole("combobox", { name: "Can use it" }) as HTMLSelectElement;
    expect(use.value).toBe("selected");
    expect(use.disabled).toBe(false);
  });

  it("narrows an audience through the select", async () => {
    renderAccess();
    await screen.findByText("Alex Kim");
    fireEvent.change(screen.getByRole("combobox", { name: "Can mint keys" }), {
      target: { value: "selected" },
    });
    await waitFor(() =>
      expect(mocks.setAccessPolicy).toHaveBeenCalledWith("endpoint-1", { mintKeys: "selected" }),
    );
  });

  it("changes one person's access level", async () => {
    renderAccess();
    await screen.findByText("Alex Kim");
    fireEvent.change(screen.getByRole("combobox", { name: "Access for alex@omni.test" }), {
      target: { value: "manage" },
    });
    await waitFor(() =>
      expect(mocks.grantAccess).toHaveBeenCalledWith("endpoint-1", {
        uid: "uid-alex",
        access: "manage",
      }),
    );
  });

  it("grants access to a person typed as an email", async () => {
    renderAccess();
    await screen.findByText("Alex Kim");
    fireEvent.input(screen.getByRole("combobox", { name: "Email or @handle" }), {
      target: { value: "sam@omni.test" },
    });
    fireEvent.click(screen.getByText("Grant access"));
    await waitFor(() =>
      expect(mocks.grantAccess).toHaveBeenCalledWith("endpoint-1", {
        uid: undefined,
        handle: undefined,
        email: "sam@omni.test",
        access: "mint",
      }),
    );
  });

  it("is read-only for someone who cannot manage the endpoint", async () => {
    mocks.access.mockResolvedValue(
      response({
        canManage: false,
        access: { level: "use", use: true, mint: false, manage: false },
      }),
    );
    renderAccess(false);
    expect(await screen.findByText("Read-only")).toBeTruthy();
    expect(
      (screen.getByRole("combobox", { name: "Can use it" }) as HTMLSelectElement).disabled,
    ).toBe(true);
    expect(screen.queryByText("Grant access")).toBeNull();
  });
});

describe("canMintKeys", () => {
  const ep = (over: Partial<InferenceEndpoint>) =>
    ({ id: "e", companyId: "org-1", ...over }) as InferenceEndpoint;

  it("follows the caller's own rights on an org endpoint, not the published audience", () => {
    // Named on an endpoint narrowed to chosen people: the form stays.
    expect(
      canMintKeys(
        ep({
          accessPolicy: {
            useKeys: "selected",
            mintKeys: "selected",
            manage: "managers",
            selected: 1,
          },
          access: { level: "mint", use: true, mint: true, manage: false },
        }),
        false,
      ),
    ).toBe(true);
    // A plain member the mint policy excludes loses it, even on a "members" use policy.
    expect(
      canMintKeys(
        ep({
          accessPolicy: {
            useKeys: "members",
            mintKeys: "selected",
            manage: "managers",
            selected: 1,
          },
          access: { level: "use", use: true, mint: false, manage: false },
        }),
        false,
      ),
    ).toBe(false);
  });

  it("falls back to the org role and audience when the backend sends no rights", () => {
    expect(
      canMintKeys(
        ep({
          accessPolicy: {
            useKeys: "members",
            mintKeys: "members",
            manage: "managers",
            selected: 0,
          },
          access: null,
        }),
        false,
      ),
    ).toBe(true);
    // Personal endpoints have no policy at all: the org-role gate decides.
    expect(canMintKeys(ep({ companyId: "", accessPolicy: null, access: null }), true)).toBe(true);
    expect(canMintKeys(ep({ companyId: "", accessPolicy: null, access: null }), false)).toBe(false);
  });
});
