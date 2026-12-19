import { afterEach, describe, expect, it, vi } from "vitest";
import { graphAPI, normalizeApp } from "./graphs";

const graph = (appID: string, archived = false) => normalizeApp({ appID, archived });
afterEach(() => vi.restoreAllMocks());

describe("personal move eligibility", () => {
  it("excludes ownership by any organization, but keeps resources only shared with one", async () => {
    vi.spyOn(graphAPI, "listMine").mockResolvedValue([
      graph("personal"),
      graph("shared"),
      graph("target-owned"),
      graph("other-owned"),
      graph("archived", true),
    ]);
    const shares = vi.spyOn(graphAPI, "shares").mockImplementation(async (id) =>
      id === "personal"
        ? []
        : [
            {
              id,
              subjectType: "company",
              subjectEmail: "",
              subjectUsername: "",
              subjectName: "",
              subjectId: id === "other-owned" ? "other" : "target",
              role: id === "shared" ? "editor" : "owner",
            },
          ],
    );
    expect((await graphAPI.listMovable()).map((item) => item.appID)).toEqual([
      "personal",
      "shared",
    ]);
    expect(shares).not.toHaveBeenCalledWith("archived");
  });

  it("fails closed when ownership cannot be verified", async () => {
    vi.spyOn(graphAPI, "listMine").mockResolvedValue([graph("unknown")]);
    vi.spyOn(graphAPI, "shares").mockRejectedValue(new Error("unavailable"));
    await expect(graphAPI.listMovable()).rejects.toThrow("unavailable");
  });

  it("removes a resource after its ownership changes", async () => {
    vi.spyOn(graphAPI, "listMine").mockResolvedValue([graph("moved")]);
    vi.spyOn(graphAPI, "shares")
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "owner",
          subjectType: "company",
          subjectEmail: "",
          subjectUsername: "",
          subjectName: "",
          subjectId: "org",
          role: "owner",
        },
      ]);
    expect(await graphAPI.listMovable()).toHaveLength(1);
    expect(await graphAPI.listMovable()).toEqual([]);
  });
});
