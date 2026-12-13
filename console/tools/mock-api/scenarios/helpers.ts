import type { Json, MockState } from "../fixtures";

/** Remove an organization and everything filed under it. */
export function removeCompany(state: MockState, companyId: string) {
  const index = state.companies.findIndex((c) => c.id === companyId);
  if (index >= 0) state.companies.splice(index, 1);
  for (const record of [
    state.members,
    state.invites,
    state.domains,
    state.inviteLinks,
    state.mcpRequests,
    state.mcpConnections,
    state.companyKeys,
    state.companyKeyEvents,
    state.companyCredits,
  ] as Array<Record<string, unknown>>) {
    delete record[companyId];
  }
  for (let i = state.apps.length - 1; i >= 0; i -= 1) {
    if (state.apps[i]!.ownerCompanyId === companyId) state.apps.splice(i, 1);
  }
  for (let i = state.endpoints.length - 1; i >= 0; i -= 1) {
    const endpoint = state.endpoints[i]!;
    if (endpoint.companyId !== companyId) continue;
    delete state.endpointKeys[endpoint.id];
    delete state.endpointAccess[endpoint.id];
    delete state.sessions[endpoint.id];
    delete state.traces[endpoint.id];
    delete state.modelsSeen[endpoint.id];
    delete state.savings[endpoint.id];
    state.endpoints.splice(i, 1);
  }
  for (let i = state.serviceAccounts.length - 1; i >= 0; i -= 1) {
    if (state.serviceAccounts[i]!.companyId === companyId) state.serviceAccounts.splice(i, 1);
  }
  for (const [provider, shares] of Object.entries(state.personalShares)) {
    state.personalShares[provider] = shares.filter((s) => s.companyId !== companyId);
  }
}

/** Change the caller's role in an organization, keeping the member roster consistent. */
export function setCallerRole(state: MockState, companyId: string, role: string) {
  const company = state.companies.find((c) => c.id === companyId);
  if (company) company.role = role;
  const roster = state.members[companyId] ?? [];
  const me = roster.find((m) => m.userUid === state.user.userID);
  if (me) me.role = role;
  // Somebody else has to own the organization.
  if (role !== "owner") {
    const owner = roster.find((m) => m.role === "owner");
    if (!owner) {
      const candidate = roster.find((m) => m.userUid !== state.user.userID);
      if (candidate) candidate.role = "owner";
    }
    // …and set its endpoints up: a member did not create them.
    const setter = roster.find((m) => m.role === "owner" && m.userUid !== state.user.userID);
    if (setter)
      for (const endpoint of state.endpoints)
        if (endpoint.companyId === companyId && endpoint.createdByUid === state.user.userID)
          endpoint.createdByUid = setter.userUid;
  }
}

/** Add a bare organization owned by the caller with nothing filed under it yet. */
export function addEmptyCompany(
  state: MockState,
  input: { id: string; slug: string; name: string; description?: string },
) {
  const created: Json = {
    id: input.id,
    slug: input.slug,
    name: input.name,
    description: input.description ?? "",
    createdAt: state.daysAgo(1),
    kind: "company",
    mainKgID: `app_${input.slug}-main_${state.user.userID}`,
    role: "owner",
  };
  state.companies.push(created);
  state.members[input.id] = [
    {
      id: state.id("m"),
      userUid: state.user.userID,
      email: state.user.email,
      name: "Pat Lee",
      handle: "pat",
      role: "owner",
      status: "active",
      createdAt: state.daysAgo(1),
    },
  ];
  state.invites[input.id] = [];
  state.domains[input.id] = [];
  state.inviteLinks[input.id] = [];
  state.mcpRequests[input.id] = [];
  state.companyKeys[input.id] = [];
  state.companyKeyEvents[input.id] = [];
  state.companyCredits[input.id] = {
    balanceTokens: 0,
    balanceMillicents: 0,
    allowances: [],
    purchases: [],
  };
  return created;
}

/** Drop every inbox item (invitations, transfers, MCP requests). */
export function clearInbox(state: MockState) {
  state.myInvitations.splice(0);
  state.incomingTransfers.splice(0);
  for (const key of Object.keys(state.mcpRequests)) state.mcpRequests[key] = [];
}
