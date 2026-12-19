import { expect, test } from "vitest";
import { createConsoleSimulator } from "./server";

// Claude auto-connect settings are security-sensitive: like the backend, the
// mock lets only owners and admins read or change them (DITTO-2405).
test("only organization managers can read or change Claude auto-connect", async () => {
  const sim = createConsoleSimulator();
  const request = (scenario: string, path: string, method = "GET", body?: unknown) =>
    sim.handle(
      new Request("http://sim" + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-sim-run": `ema-${scenario}`,
          "x-sim-scenario": scenario,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  type Row = { id: string; role: string; kind: string };
  const teamCompany = async (scenario: string, roles: string[]) => {
    const listed = (await (await request(scenario, "/api/v5/companies")).json()) as {
      companies: Row[];
    };
    return listed.companies.find((c) => c.kind === "company" && roles.includes(c.role));
  };
  try {
    const issuer = "https://identity.anthropic.com/issuers/iss_test";
    const member = await teamCompany("org-member", ["member", "viewer"]);
    expect(member).toBeTruthy();
    const path = `/api/v5/companies/${member!.id}/enterprise-auth`;
    expect(
      (await request("org-member", path, "PUT", { enabled: true, trustedIssuer: issuer })).status,
    ).toBe(403);
    expect((await request("org-member", path)).status).toBe(403);

    const owned = await teamCompany("org-owner", ["owner", "admin"]);
    expect(owned).toBeTruthy();
    const ownedPath = `/api/v5/companies/${owned!.id}/enterprise-auth`;
    const saved = await request("org-owner", ownedPath, "PUT", {
      enabled: true,
      trustedIssuer: issuer,
    });
    expect(saved.status).toBe(200);
    const read = await (await request("org-owner", ownedPath)).json();
    expect(read).toMatchObject({
      enabled: true,
      trustedIssuer: issuer,
      issuerKind: "claude",
      tenantId: owned!.id,
    });
  } finally {
    sim.dispose();
  }
});
