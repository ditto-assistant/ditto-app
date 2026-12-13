import { describe, expect, it, vi } from "vitest";
import { fetchDitto } from "@heyditto/console-core";
import { inferenceAPI } from "./inference";
vi.mock("@heyditto/console-core", () => ({ fetchDitto: vi.fn() }));
describe("unavailable tool source ownership", () => {
  it("requires explicit personal ownership before offering a personal repair", async () => {
    vi.mocked(fetchDitto).mockResolvedValue({
      unavailableSources: [
        { name: "Unknown owner", prefix: "unknown" },
        { name: "Organization", prefix: "org", personal: false },
        { name: "Personal", prefix: "mine", personal: true },
      ],
    });
    const catalog = await inferenceAPI.endpointTools("endpoint");
    expect(catalog.unavailableSources.map((source) => source.personal)).toEqual([
      false,
      false,
      true,
    ]);
  });
});
