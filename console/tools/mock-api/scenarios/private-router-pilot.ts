import type { Scenario } from "./types";
import { personal } from "./personal";

/** Synthetic pilot; the default worlds never expose these private controls. */
export const privateRouterPilot: Scenario = {
  name: "private-router-pilot",
  label: "Private Router pilot",
  description:
    "A synthetic owner with a BYOK endpoint and private upstream controls. No real provider credentials or inference.",
  qa: {
    workspace: { admin: { kind: "personal" }, developer: { kind: "personal" } },
    routes: {
      admin: ["/"],
      developer: ["/endpoints", "/endpoints/__first_endpoint__?tab=access&section=budget"],
    },
  },
  build: (base) => {
    const state = personal.build(base);
    const endpoint = state.endpoints.find((row) => row.companyId === "");
    if (!endpoint) throw new Error("Private Router fixture requires a personal endpoint");
    Object.assign(endpoint, {
      name: "Private Router test",
      model: "z-ai/glm-5.3-flash",
      billingMode: "byok",
      providerKeyIds: [],
      tools: [],
      privateUpstreamRoutingAllowed: true,
      privateImpalaReviewAllowed: true,
      providerOptions: {
        temperature: 0.2,
        private_upstream_routing: { enabled: false, routes: [] },
      },
    });
    state.personalKeys.push({
      id: "20000000-0000-4000-8000-000000000001",
      provider: "custom_openai",
      label: "Test connection",
      keyHint: "test",
      keyType: "authorization",
      configured: true,
      enabled: true,
      baseUrlOverride: "https://inference.example.invalid/v1",
      templateParams: {},
      metadata: {},
    });
    return state;
  },
};
