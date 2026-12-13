import { describe, expect, it, vi } from "vitest";
import type { ReviewRepository } from "@heyditto/api-client";
import {
  AddRepositoryError,
  addRepository,
  DEDICATED_ENDPOINT,
  dedicatedSlug,
} from "./addRepository";

const conflict = (message = "an endpoint with this slug already exists") =>
  Object.assign(new Error(message), { status: 409 });

function deps(overrides: Record<string, unknown> = {}) {
  const slugs = new Set<string>();
  const base = {
    createReviewEndpoint: vi.fn(async () => ({ id: "shared" })),
    createEndpoint: vi.fn(async (input: { slug?: string; name?: string }) => {
      // The backend's (user_id, slug) unique index.
      if (slugs.has(input.slug!)) throw conflict();
      slugs.add(input.slug!);
      return { id: `ep-${input.slug}`, name: input.name };
    }),
    removeEndpoint: vi.fn(async (_id: string) => undefined),
    save: vi.fn(async (endpointId: string) => ({ id: "repo", endpointId }) as ReviewRepository),
    // What a re-read finds: nothing saved, unless a test says otherwise.
    verify: vi.fn(async (_endpointId: string): Promise<ReviewRepository | null> => null),
    isActive: () => true,
    sleep: vi.fn(async (_ms: number) => undefined),
  };
  const d = { ...base, ...overrides } as typeof base;
  return { d, slugs };
}

describe("adding a repository", () => {
  it("defaults to the backend's own Ditto Review endpoint: one code path, nothing created", async () => {
    const { d } = deps();
    const saved = await addRepository(d, "", "acme/api", "");
    expect(d.createReviewEndpoint).toHaveBeenCalledTimes(1);
    expect(d.createEndpoint).not.toHaveBeenCalled();
    expect(saved?.endpointId).toBe("shared");
  });

  it("derives a dedicated endpoint's slug from owner and repository", () => {
    // The same short name in two organizations never collides.
    expect(dedicatedSlug("acme/api")).toBe("review-acme-api");
    expect(dedicatedSlug("beta/api")).toBe("review-beta-api");
    expect(dedicatedSlug("Acme.Inc/My_API")).toBe("review-acme-inc-my-api");
    expect(dedicatedSlug("acme/api", 3)).toBe("review-acme-api-3");
    const long = dedicatedSlug(`${"o".repeat(40)}/${"r".repeat(40)}`, 2);
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long.endsWith("-2")).toBe(true);
    expect(long).toMatch(/^[a-z0-9][a-z0-9-]{1,63}$/);
  });

  it("gives two organizations' api repositories separate endpoints", async () => {
    const { d } = deps();
    await addRepository(d, DEDICATED_ENDPOINT, "acme/api", "org-a");
    await addRepository(d, DEDICATED_ENDPOINT, "beta/api", "org-b");
    expect(d.createEndpoint.mock.calls.map(([input]) => input.slug)).toEqual([
      "review-acme-api",
      "review-beta-api",
    ]);
    expect(d.save.mock.calls.map(([id]) => id)).toEqual([
      "ep-review-acme-api",
      "ep-review-beta-api",
    ]);
  });

  it("deletes the endpoint it created, exactly once, when the save fails", async () => {
    const { d } = deps({
      save: vi.fn(async () => {
        throw conflict("This repository is already set up for Ditto Review.");
      }),
    });
    await expect(addRepository(d, DEDICATED_ENDPOINT, "acme/api", "")).rejects.toThrow(
      /acme\/api was not added: This repository is already set up for Ditto Review\. The endpoint created for it was deleted again\./,
    );
    expect(d.createEndpoint).toHaveBeenCalledTimes(1);
    expect(d.removeEndpoint).toHaveBeenCalledTimes(1);
    expect(d.removeEndpoint).toHaveBeenCalledWith("ep-review-acme-api");
  });

  it("says so when that delete fails too, naming the endpoint left behind", async () => {
    const { d } = deps({
      save: vi.fn(async () => {
        throw Object.assign(new Error("GitHub App lookup failed"), { status: 422 });
      }),
      removeEndpoint: vi.fn(async () => {
        throw new Error("network down");
      }),
    });
    const failure = await addRepository(d, DEDICATED_ENDPOINT, "acme/api", "").catch(
      (cause: AddRepositoryError) => cause,
    );
    expect(failure).toBeInstanceOf(AddRepositoryError);
    expect((failure as AddRepositoryError).message).toMatch(
      /could not be deleted \(network down\): delete it on the Endpoints page/,
    );
    expect((failure as AddRepositoryError).strandedEndpoint?.id).toBe("ep-review-acme-api");
  });

  it("re-adds a repository whose endpoint was kept: the next free slug, not a 409", async () => {
    const { d, slugs } = deps();
    slugs.add("review-acme-api"); // left from the first add, kept on remove
    const saved = await addRepository(d, DEDICATED_ENDPOINT, "acme/api", "");
    expect(d.createEndpoint.mock.calls.map(([input]) => input.slug)).toEqual([
      "review-acme-api",
      "review-acme-api-2",
    ]);
    expect(saved?.endpointId).toBe("ep-review-acme-api-2");
    expect(d.removeEndpoint).not.toHaveBeenCalled();
  });

  it("does not retry other failures, like a plan's endpoint limit", async () => {
    const { d } = deps({
      createEndpoint: vi.fn(async () => {
        throw Object.assign(new Error("Your plan allows 2 inference endpoint(s)"), {
          status: 403,
        });
      }),
    });
    await expect(addRepository(d, DEDICATED_ENDPOINT, "acme/api", "")).rejects.toThrow(
      /plan allows 2/,
    );
    expect(d.createEndpoint).toHaveBeenCalledTimes(1);
    expect(d.save).not.toHaveBeenCalled();
  });

  it("undoes the endpoint when the form went away before the save", async () => {
    let active = true;
    const { d } = deps({ isActive: () => active });
    d.createEndpoint.mockImplementationOnce(async (input) => {
      active = false; // navigated away while the endpoint was being created
      return { id: `ep-${input.slug}`, name: input.name };
    });
    expect(await addRepository(d, DEDICATED_ENDPOINT, "acme/api", "")).toBeNull();
    expect(d.save).not.toHaveBeenCalled();
    expect(d.removeEndpoint).toHaveBeenCalledTimes(1);
  });

  it("keeps the endpoint when a lost response hid a save that succeeded (round 9 M1)", async () => {
    let saved: ReviewRepository | null = null;
    const { d } = deps({
      save: vi.fn(async (endpointId: string) => {
        // The PUT commits, then the response never arrives.
        saved = { id: "repo", endpointId, fullName: "acme/api" } as ReviewRepository;
        throw new TypeError("Failed to fetch");
      }),
      verify: vi.fn(async (endpointId: string) =>
        saved?.endpointId === endpointId ? saved : null,
      ),
    });
    const result = await addRepository(d, DEDICATED_ENDPOINT, "acme/api", "");
    expect(result?.endpointId).toBe("ep-review-acme-api");
    expect(d.verify).toHaveBeenCalledWith("ep-review-acme-api");
    expect(d.removeEndpoint).not.toHaveBeenCalled();
  });

  it.each([
    ["a 502 from the edge", Object.assign(new Error("Bad gateway"), { status: 502 })],
    ["a 524 timeout", Object.assign(new Error("A timeout occurred"), { status: 524 })],
    ["a 408", Object.assign(new Error("Request timeout"), { status: 408 })],
    ["no response at all", new TypeError("Failed to fetch")],
  ])(
    "after %s, never deletes: re-reads with backoff and keeps the endpoint (round 10 M5)",
    async (_why, failure) => {
      const { d } = deps({
        save: vi.fn(async () => {
          throw failure;
        }),
      });
      await expect(addRepository(d, DEDICATED_ENDPOINT, "acme/api", "")).rejects.toThrow(
        /couldn't confirm whether acme\/api was saved.*kept in case it was.*delete it on the Endpoints page/,
      );
      expect(d.sleep.mock.calls.map(([ms]) => ms)).toEqual([2000, 5000, 10000]);
      expect(d.verify).toHaveBeenCalledTimes(3);
      expect(d.removeEndpoint).not.toHaveBeenCalled();
    },
  );

  it("deletes at once on a definite refusal, without a re-read", async () => {
    const { d } = deps({
      save: vi.fn(async () => {
        throw Object.assign(new Error("invalid Ditto Review configuration"), { status: 400 });
      }),
    });
    await expect(addRepository(d, DEDICATED_ENDPOINT, "acme/api", "")).rejects.toThrow(
      /deleted again/,
    );
    expect(d.verify).not.toHaveBeenCalled();
    expect(d.removeEndpoint).toHaveBeenCalledTimes(1);
  });

  it("keeps the endpoint, and says so, when the outcome stays unknown", async () => {
    const { d } = deps({
      save: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      verify: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    });
    const failure = await addRepository(d, DEDICATED_ENDPOINT, "acme/api", "").catch(
      (cause: AddRepositoryError) => cause,
    );
    expect(failure).toBeInstanceOf(AddRepositoryError);
    expect((failure as AddRepositoryError).message).toMatch(
      /couldn't confirm whether acme\/api was saved.*couldn't check again.*kept in case it was/,
    );
    expect((failure as AddRepositoryError).strandedEndpoint?.id).toBe("ep-review-acme-api");
    expect(d.removeEndpoint).not.toHaveBeenCalled();
  });

  it("finds a save a 524 hid once the origin commits it, on a later re-read (P6)", async () => {
    let reads = 0;
    const { d } = deps({
      save: vi.fn(async () => {
        throw Object.assign(new Error("A timeout occurred"), { status: 524 });
      }),
      // The row commits after the first re-read.
      verify: vi.fn(async (endpointId: string) =>
        ++reads >= 2 ? ({ id: "repo", endpointId } as ReviewRepository) : null,
      ),
    });
    const saved = await addRepository(d, DEDICATED_ENDPOINT, "acme/api", "");
    expect(saved?.endpointId).toBe("ep-review-acme-api");
    expect(d.removeEndpoint).not.toHaveBeenCalled();
  });

  it.each([
    ["a 429", 429],
    ["a 408", 408],
  ])("treats %s as an unknown outcome, not a refusal", async (_why, code) => {
    const { d } = deps({
      save: vi.fn(async () => {
        throw Object.assign(new Error("busy"), { status: code });
      }),
    });
    await expect(addRepository(d, DEDICATED_ENDPOINT, "acme/api", "")).rejects.toThrow(/kept/);
    expect(d.removeEndpoint).not.toHaveBeenCalled();
  });
});
