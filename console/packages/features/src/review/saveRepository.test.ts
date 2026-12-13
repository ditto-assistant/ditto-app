import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewRepository } from "@heyditto/api-client";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@heyditto/api-client", async (original) => ({
  ...(await original<typeof import("@heyditto/api-client")>()),
  reviewAPI: { save: mocks.save },
}));

const { saveRepositoryChange } = await import("./saveRepository");

const repo = (o: Partial<ReviewRepository> = {}): ReviewRepository =>
  ({
    id: "repo-1",
    repoId: 1,
    companyId: null,
    fullName: "o/r",
    endpointId: "ep-1",
    enabled: true,
    verify: true,
    reviewDrafts: false,
    instructions: "",
    budgetCents: 100,
    maxMinutes: 30,
    lastError: "",
    minConfidence: 70,
    minSeverity: "medium",
    revision: 4,
    ...o,
  }) as ReviewRepository;
const conflict = (current?: ReviewRepository) =>
  Object.assign(new Error("These settings were changed in another tab or by someone else."), {
    status: 409,
    code: "review_settings_conflict",
    params: current ? { current, revision: current.revision } : { revision: 0 },
  });

describe("round 12 M7: one-field saves carry the settings revision", () => {
  beforeEach(() => mocks.save.mockReset());

  it("sends ifRevision from the read it changes (pause, resume, endpoint move)", async () => {
    mocks.save.mockResolvedValue(repo({ enabled: false, revision: 5 }));
    await saveRepositoryChange("c", repo(), { enabled: false });
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save.mock.calls[0]![1]).toMatchObject({ enabled: false, ifRevision: 4 });
  });

  it("sends no ifRevision when the read had no revision (a backend without #3080)", async () => {
    mocks.save.mockResolvedValue(repo());
    await saveRepositoryChange("c", repo({ revision: undefined }), { endpointId: "ep-2" });
    expect(mocks.save.mock.calls[0]![1]).not.toHaveProperty("ifRevision");
  });

  it("applies the change on top of a save made in between, with its revision", async () => {
    const theirs = repo({ minConfidence: 85, revision: 5 });
    mocks.save.mockRejectedValueOnce(conflict(theirs)).mockResolvedValueOnce(repo({ revision: 6 }));
    await saveRepositoryChange("c", repo(), { enabled: false });
    expect(mocks.save).toHaveBeenCalledTimes(2);
    // My one change on their save, with their revision; their confidence is
    // never sent back as anything else (omitted keeps the saved value).
    const resent = mocks.save.mock.calls[1]![1] as Record<string, unknown>;
    expect(resent).toMatchObject({ enabled: false, ifRevision: 5 });
    expect(resent.minConfidence === undefined || resent.minConfidence === 85).toBe(true);
  });

  it("refuses when someone changed the same field, and when the repository was removed", async () => {
    mocks.save.mockRejectedValueOnce(conflict(repo({ endpointId: "ep-9", revision: 5 })));
    await expect(saveRepositoryChange("c", repo(), { endpointId: "ep-2" })).rejects.toThrow(
      /Someone else changed .* just now, so this change wasn't saved/,
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
    mocks.save.mockRejectedValueOnce(conflict());
    await expect(saveRepositoryChange("c", repo(), { enabled: false })).rejects.toThrow(
      /removed from Ditto Review/,
    );
  });
});
