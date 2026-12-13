import { chatAgentAPI } from "./agents";
import { graphAPI } from "./graphs";
import { inferenceAPI } from "./inference";
import type { Company } from "./types";

export type MoveResource = {
  id: string;
  key: string;
  name: string;
  kind: "app" | "ditto" | "endpoint" | "agent";
  detail: string;
  companyId: string;
  kgId?: string;
  blocked?: string;
};
export type MoveDestination =
  | { kind: "workspace"; id: string; label: string; role?: string; companySlug?: string }
  | { kind: "person"; id: string; label: string }
  | { kind: "ditto"; id: string; label: string };
export type MoveResult = {
  resource: MoveResource;
  status: "moved" | "pending" | "failed";
  detail: string;
};

export const canonicalMoveKg = (kg: string) =>
  !kg || kg === "main" || kg.startsWith("user_memories_") ? "main" : kg;

/** Source is explicit: workspace:<company ID or empty>, or ditto:<knowledge graph ID>. */
export async function listMoveResources(
  source: string,
  companies: Company[],
): Promise<MoveResource[]> {
  const id = source.slice(source.indexOf(":") + 1);
  if (source.startsWith("ditto:")) {
    const agents = await chatAgentAPI.list({ kg: id || "main" });
    return agents
      .filter((a) => a.kind !== "main" && canonicalMoveKg(a.kgId) === canonicalMoveKg(id))
      .map((a) => ({
        id: a.id,
        key: `agent:${a.id}`,
        name: a.name || "Untitled agent",
        kind: "agent",
        detail: `${a.threadCount} threads · connections move with this agent`,
        companyId: "",
        kgId: a.kgId,
      }));
  }
  const company = companies.find((c) => c.id === id);
  if (id && !company) throw new Error("This source organization is no longer available.");
  const [graphs, endpoints] = await Promise.all([
    id
      ? graphAPI
          .listForCompany(id)
          .then((rows) => rows.filter((g) => g.role === "owner" && !g.isMain))
      : graphAPI.listMovable(),
    inferenceAPI.list(id),
  ]);
  return [
    ...graphs.map(
      (g): MoveResource => ({
        id: g.appID,
        key: `graph:${g.appID}`,
        name: g.name || g.appID,
        kind: g.kind === "app" ? "app" : "ditto",
        companyId: id,
        detail: g.slug || g.appID,
        blocked:
          company?.kind === "company" && company.role !== "owner"
            ? "Only the organization owner can transfer this resource."
            : undefined,
      }),
    ),
    ...endpoints.endpoints
      .filter((e) => e.companyId === id)
      .map(
        (e): MoveResource => ({
          id: e.id,
          key: `endpoint:${e.id}`,
          name: e.name || e.slug,
          kind: "endpoint",
          companyId: id,
          kgId: e.kgId,
          detail: e.slug,
          blocked:
            company && !["owner", "admin"].includes(company.role)
              ? "An owner or admin must move this endpoint."
              : undefined,
        }),
      ),
  ];
}

export function moveRestriction(
  resource: MoveResource,
  destination: MoveDestination | null,
): string | undefined {
  if (resource.blocked) return resource.blocked;
  if (!destination) return undefined;
  if (destination.kind === "ditto") {
    if (resource.kind !== "agent" && resource.kind !== "endpoint")
      return "Choose an organization or person to transfer ownership.";
    if (canonicalMoveKg(resource.kgId ?? "") === canonicalMoveKg(destination.id))
      return "Already in this Ditto.";
    return undefined;
  }
  if (destination.kind === "person") return undefined;
  if (resource.kind === "agent")
    return "Choose a Ditto inside the destination workspace, or a person.";
  if (resource.companyId === destination.id) return "Already in this workspace.";
  if (resource.kind !== "endpoint" && !destination.id)
    return "Choose a person to transfer this resource to a personal account.";
  if (
    resource.kind === "endpoint" &&
    destination.id &&
    !["owner", "admin"].includes(destination.role ?? "")
  )
    return "An owner or admin must receive this endpoint.";
  return undefined;
}

/** Execute one reviewed item. Never turn a pending offer into a reported completed move. */
export async function moveResource(
  resource: MoveResource,
  destination: MoveDestination,
): Promise<MoveResult> {
  const restriction = moveRestriction(resource, destination);
  if (restriction) throw new Error(restriction);
  if (
    destination.kind === "ditto" ||
    (destination.kind === "person" && (resource.kind === "agent" || resource.kind === "endpoint"))
  ) {
    let agentId = resource.id;
    if (resource.kind === "endpoint") {
      const agents = await chatAgentAPI.list({ kg: resource.kgId || "main" });
      const agent = agents.find((a) =>
        a.connections.some((c) => c.kind === "inference_endpoint" && c.refId === resource.id),
      );
      if (!agent) throw new Error("Could not find this endpoint's agent. Refresh and try again.");
      agentId = agent.id;
    }
    if (destination.kind === "person") {
      if (await chatAgentAPI.pendingTransfer(agentId, resource.kgId || "main"))
        throw new Error(
          "This agent already has a pending transfer. Resolve it in Ditto before trying again.",
        );
      await chatAgentAPI.createTransfer(agentId, resource.kgId || "main", destination.id);
      return {
        resource,
        status: "pending",
        detail: `Waiting for ${destination.label} to accept in Ditto. The agent, threads, and connected credentials transfer together.`,
      };
    }
    await chatAgentAPI.move(agentId, resource.kgId || "main", destination.id);
    return {
      resource,
      status: "moved",
      detail: `Moved with threads and connections to ${destination.label}.`,
    };
  }
  if (resource.kind === "endpoint") {
    await inferenceAPI.move(resource.id, destination.id);
    return {
      resource,
      status: "moved",
      detail: destination.id
        ? `Moved to ${destination.label}. Keys follow.`
        : "Returned to the endpoint creator's personal workspace. Keys follow.",
    };
  }
  const existing = await graphAPI.pendingTransfer(resource.id);
  if (existing)
    throw new Error(
      "A transfer is already pending. Resolve it on the resource page before moving again.",
    );
  const transfer = await graphAPI.createTransfer(
    resource.id,
    destination.kind === "person"
      ? { target: destination.id }
      : destination.companySlug
        ? { targetCompanySlug: destination.companySlug }
        : { targetCompanyId: destination.id },
  );
  if (destination.kind === "workspace" && destination.role === "owner") {
    try {
      await graphAPI.acceptTransfer(transfer.transferId);
      return { resource, status: "moved", detail: `Ownership moved to ${destination.label}.` };
    } catch {
      return {
        resource,
        status: "pending",
        detail:
          "Transfer created, but acceptance did not complete. Check incoming transfers before retrying.",
      };
    }
  }
  return {
    resource,
    status: "pending",
    detail: `Waiting for ${destination.label} to accept. Ownership has not changed.`,
  };
}
