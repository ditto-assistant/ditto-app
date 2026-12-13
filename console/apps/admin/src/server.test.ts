import { expect, it } from "vitest";
import server from "./server";

it("allows every selectable backend API origin", async () => {
  const response = await server.fetch(new Request("https://console.example.test"), {
    ASSETS: { fetch: async () => new Response("ok") },
  });
  const policy = response.headers.get("Content-Security-Policy");

  expect(policy).not.toContain("staging-api-*");
  expect(policy).toContain("https://api.heyditto.ai");
  expect(policy).toContain("https://staging-api.heyditto.ai");
  expect(policy).toContain("script-src 'self' https://apis.google.com");
  for (let number = 2; number <= 8; number += 1) {
    expect(policy).toContain(`https://staging-api-${number}.heyditto.ai`);
  }
});
