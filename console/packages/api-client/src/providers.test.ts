import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchDitto } from "@heyditto/console-core";
import { companyInferenceAPI } from "./providers";

vi.mock("@heyditto/console-core", () => ({ fetchDitto: vi.fn() }));

describe("company provider key response contract", () => {
  beforeEach(() => vi.mocked(fetchDitto).mockReset());

  it.each([{}, { keys: null }])(
    "normalizes partial HTTP responses before callers read keys",
    async (raw) => {
      vi.mocked(fetchDitto).mockResolvedValue(raw);
      const response = await companyInferenceAPI.providerKeys("company one");
      expect(response.keys).toEqual([]);
      expect(response.events).toEqual([]);
      expect(response.canManage).toBe(false);
      expect(fetchDitto).toHaveBeenCalledWith("/api/v5/companies/company%20one/provider-keys");
    },
  );
});
