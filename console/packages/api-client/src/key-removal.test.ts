import { expect, it, vi } from "vitest";
import { personalKeysAPI } from "./providers";

const request = vi.hoisted(() => vi.fn());
vi.mock("@heyditto/console-core", () => ({ fetchDitto: request }));

it.each(["", "secondary"])("removes only the selected key with label %j", async (label) => {
  await personalKeysAPI.remove("example", label);
  expect(request).toHaveBeenCalledWith("/api/v5/key-storage", {
    method: "DELETE",
    body: { providers: [], keys: [{ provider: "example", label }] },
  });
});
