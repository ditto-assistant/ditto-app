import { afterEach, describe, expect, it, vi } from "vitest";
import { graphAPI, normalizeApp } from "./graphs";
import { inferenceAPI, normalizeEndpoint } from "./inference";
import { chatAgentAPI } from "./agents";
import {
  listMoveResources,
  moveResource,
  moveRestriction,
  type MoveDestination,
  type MoveResource,
} from "./resource-moves";
import type { Company, GraphTransferResponse } from "./types";

const graph: MoveResource = {
  id: "g",
  key: "graph:g",
  name: "Research",
  kind: "ditto",
  detail: "",
  companyId: "",
};
const endpoint: MoveResource = { ...graph, id: "e", key: "endpoint:e", kind: "endpoint", kgId: "" };
const org: MoveDestination = { kind: "workspace", id: "org", label: "Team", role: "owner" };
afterEach(() => vi.restoreAllMocks());

describe("generalized resource moves", () => {
  it("excludes the main agent and agents in other locations", async () => {
    vi.spyOn(chatAgentAPI, "list").mockResolvedValue([
      { id: "main", kind: "main", kgId: "" },
      { id: "chat", kind: "chat", kgId: "", threadCount: 2 },
      { id: "elsewhere", kind: "chat", kgId: "app_other" },
    ] as Awaited<ReturnType<typeof chatAgentAPI.list>>);
    expect((await listMoveResources("ditto:main", [])).map((r) => r.id)).toEqual(["chat"]);
  });
  it("offers agents and their credentials to a person without moving them immediately", async () => {
    vi.spyOn(chatAgentAPI, "pendingTransfer").mockResolvedValue(null);
    const offer = vi.spyOn(chatAgentAPI, "createTransfer").mockResolvedValue({ transferId: 12 });
    const move = vi.spyOn(chatAgentAPI, "move");
    const result = await moveResource(
      { ...endpoint, kind: "agent", id: "agent" },
      { kind: "person", id: "@brian", label: "@brian" },
    );
    expect(result.status).toBe("pending");
    expect(offer).toHaveBeenCalledWith("agent", "main", "@brian");
    expect(move).not.toHaveBeenCalled();
  });
  it("does not overwrite a pending agent offer", async () => {
    vi.spyOn(chatAgentAPI, "pendingTransfer").mockResolvedValue({ transferId: 12 });
    const offer = vi.spyOn(chatAgentAPI, "createTransfer");
    await expect(
      moveResource(
        { ...endpoint, kind: "agent" },
        { kind: "person", id: "@brian", label: "@brian" },
      ),
    ).rejects.toThrow("pending transfer");
    expect(offer).not.toHaveBeenCalled();
  });
  it("loads organization-owned graphs, excludes shared and main graphs, and preserves owner-only restrictions", async () => {
    vi.spyOn(graphAPI, "listForCompany").mockResolvedValue([
      { appID: "own", name: "Owned", role: "owner", isMain: false, kind: "graph" },
      { appID: "main", role: "owner", isMain: true },
      { appID: "shared", role: "editor", isMain: false },
    ] as Awaited<ReturnType<typeof graphAPI.listForCompany>>);
    vi.spyOn(inferenceAPI, "list").mockResolvedValue({
      endpoints: [normalizeEndpoint({ id: "e", companyId: "org" })],
      baseUrl: "",
      used: 1,
      limit: 5,
    });
    const resources = await listMoveResources("workspace:org", [
      { id: "org", kind: "company", role: "admin" },
    ] as Company[]);
    expect(resources.map((r) => r.id)).toEqual(["own", "e"]);
    expect(resources[0]?.blocked).toContain("organization owner");
    expect(resources[1]?.blocked).toBeUndefined();
  });
  it("does not mistake endpoints created by the caller in other organizations for personal endpoints", async () => {
    vi.spyOn(graphAPI, "listMovable").mockResolvedValue([
      normalizeApp({ appID: "g", kind: "graph" }),
    ]);
    vi.spyOn(inferenceAPI, "list").mockResolvedValue({
      endpoints: [
        normalizeEndpoint({ id: "personal" }),
        normalizeEndpoint({ id: "team", companyId: "org" }),
      ],
      baseUrl: "",
      used: 2,
      limit: 5,
    });
    expect((await listMoveResources("workspace:", [])).map((r) => r.id)).toEqual(["g", "personal"]);
  });
  it("blocks same-source, unsupported, and unauthorized destinations", () => {
    expect(moveRestriction(endpoint, { ...org, id: "" })).toContain("Already");
    expect(moveRestriction(graph, { kind: "ditto", id: "new", label: "New" })).toContain(
      "ownership",
    );
    expect(
      moveRestriction(endpoint, { kind: "person", id: "@pat", label: "@pat" }),
    ).toBeUndefined();
    expect(moveRestriction(endpoint, { ...org, role: "member" })).toContain("owner or admin");
    expect(
      moveRestriction(
        { ...endpoint, kgId: "user_memories_pat" },
        { kind: "ditto", id: "main", label: "Main" },
      ),
    ).toContain("Already");
  });
  it("uses the dedicated endpoint move endpoint so keys follow, including return to creator", async () => {
    const moved = vi.spyOn(inferenceAPI, "move").mockResolvedValue(normalizeEndpoint({ id: "e" }));
    const patch = vi.spyOn(inferenceAPI, "update");
    const result = await moveResource(
      { ...endpoint, companyId: "org" },
      { kind: "workspace", id: "", label: "Personal" },
    );
    expect(moved).toHaveBeenCalledWith("e", "");
    expect(patch).not.toHaveBeenCalled();
    expect(result.detail).toContain("creator");
  });
  it("accepts exactly the newly created offer when the recipient organization is owned", async () => {
    vi.spyOn(graphAPI, "pendingTransfer").mockResolvedValue(null);
    vi.spyOn(graphAPI, "createTransfer").mockResolvedValue({
      transferId: 123,
    } as GraphTransferResponse);
    const accept = vi.spyOn(graphAPI, "acceptTransfer").mockResolvedValue({ ok: true });
    expect((await moveResource(graph, org)).status).toBe("moved");
    expect(accept).toHaveBeenCalledWith(123);
  });
  it("reports pending when acceptance fails and does not overwrite an existing transfer", async () => {
    const pending = vi.spyOn(graphAPI, "pendingTransfer").mockResolvedValue(null);
    const offer = vi
      .spyOn(graphAPI, "createTransfer")
      .mockResolvedValue({ transferId: 123 } as GraphTransferResponse);
    vi.spyOn(graphAPI, "acceptTransfer").mockRejectedValue(new Error("offline"));
    expect((await moveResource(graph, org)).status).toBe("pending");
    pending.mockResolvedValue({ transferId: 123 } as NonNullable<
      Awaited<ReturnType<typeof graphAPI.pendingTransfer>>
    >);
    await expect(moveResource(graph, org)).rejects.toThrow("already pending");
    expect(offer).toHaveBeenCalledTimes(1);
  });
  it("offers to external organizations by handle and leaves acceptance to their owner", async () => {
    vi.spyOn(graphAPI, "pendingTransfer").mockResolvedValue(null);
    const offer = vi
      .spyOn(graphAPI, "createTransfer")
      .mockResolvedValue({ transferId: 123 } as GraphTransferResponse);
    const accept = vi.spyOn(graphAPI, "acceptTransfer");
    expect(
      (
        await moveResource(graph, {
          kind: "workspace",
          id: "external:team",
          companySlug: "team",
          label: "@team",
        })
      ).status,
    ).toBe("pending");
    expect(offer).toHaveBeenCalledWith("g", { targetCompanySlug: "team" });
    expect(accept).not.toHaveBeenCalled();
  });
  it("leaves organization admins and people with pending offers, never a completed move", async () => {
    vi.spyOn(graphAPI, "pendingTransfer").mockResolvedValue(null);
    vi.spyOn(graphAPI, "createTransfer").mockResolvedValue({
      transferId: 123,
    } as GraphTransferResponse);
    const accept = vi.spyOn(graphAPI, "acceptTransfer");
    expect((await moveResource(graph, { ...org, role: "admin" })).status).toBe("pending");
    expect((await moveResource(graph, { kind: "person", id: "@sam", label: "@sam" })).status).toBe(
      "pending",
    );
    expect(accept).not.toHaveBeenCalled();
  });
  it("moves an endpoint through its agent so existing threads travel with it", async () => {
    vi.spyOn(chatAgentAPI, "list").mockResolvedValue([
      { id: "agent", connections: [{ kind: "inference_endpoint", refId: "e" }] },
    ] as Awaited<ReturnType<typeof chatAgentAPI.list>>);
    const move = vi.spyOn(chatAgentAPI, "move").mockResolvedValue({});
    await moveResource(endpoint, { kind: "ditto", id: "app_target", label: "Target" });
    expect(move).toHaveBeenCalledWith("agent", "main", "app_target");
  });
  it("fails closed when the endpoint agent cannot be resolved", async () => {
    vi.spyOn(chatAgentAPI, "list").mockResolvedValue([]);
    const move = vi.spyOn(chatAgentAPI, "move");
    await expect(
      moveResource(endpoint, { kind: "ditto", id: "app_target", label: "Target" }),
    ).rejects.toThrow("agent");
    expect(move).not.toHaveBeenCalled();
  });
});
