import type { InferenceEndpointInput, ReviewRepository } from "@heyditto/api-client";
import { usdToCredits } from "@heyditto/console-core";
import { reviewSaveProblem } from "./model";

/** The Add form's choice that creates an endpoint for this repository alone. */
export const DEDICATED_ENDPOINT = "__dedicated__";

/** What the backend's CreateReviewEndpoint sets up, mirrored for a dedicated endpoint. */
export const REVIEW_ENDPOINT_MODEL = "z-ai/glm-5.3-flash";
export const REVIEW_ENDPOINT_LIMIT_USD = 20;

const SLUG_MAX = 64;

/**
 * A dedicated endpoint's slug, from the owner and the repository: `acme/api`
 * and `beta/api` never share one. `attempt` > 1 adds a suffix for a slug
 * already taken (a repository removed with its endpoint kept, say).
 */
export function dedicatedSlug(fullName: string, attempt = 1): string {
  const clean = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const [owner = "", repo = ""] = fullName.split("/");
  const suffix = attempt > 1 ? `-${attempt}` : "";
  const body = `review-${clean(owner)}-${clean(repo)}`.replace(/-+$/g, "");
  return `${body.slice(0, SLUG_MAX - suffix.length).replace(/-+$/g, "")}${suffix}`;
}

export class AddRepositoryError extends Error {
  constructor(
    message: string,
    /** A dedicated endpoint that was created and could not be deleted again. */
    readonly strandedEndpoint?: { id: string; name: string },
  ) {
    super(message);
    this.name = "AddRepositoryError";
  }
}

export interface AddRepositoryDeps {
  /** `POST /api/v5/review/endpoint`: this workspace's Ditto Review endpoint (found or created). */
  createReviewEndpoint: () => Promise<{ id: string }>;
  /** `POST /api/v5/inference/endpoints`. */
  createEndpoint: (input: InferenceEndpointInput) => Promise<{ id: string; name?: string }>;
  /** `DELETE /api/v5/inference/endpoints/{id}`. */
  removeEndpoint: (id: string) => Promise<unknown>;
  /** `PUT /api/v5/review/repositories` with this endpoint. */
  save: (endpointId: string) => Promise<ReviewRepository>;
  /**
   * Re-read the list after a save whose outcome is unknown (a lost response,
   * a 502/524, a timeout): the repository saved on this endpoint, or null.
   */
  verify: (endpointId: string) => Promise<ReviewRepository | null>;
  /** False once the form is gone (the person navigated away). */
  isActive: () => boolean;
  /** Wait (tests pass an instant one). */
  sleep?: (ms: number) => Promise<void>;
}

const status = (cause: unknown) =>
  cause && typeof cause === "object" ? (cause as { status?: number }).status : undefined;
/**
 * A definite refusal: the backend answered and did not save (a 4xx other than
 * 408). Anything else (no response, a 5xx such as a 502/524 from the edge, a
 * timeout) may have been saved with only the response lost.
 */
export const definiteRefusal = (cause: unknown) => {
  const code = status(cause);
  // 408 and 429 may have reached the origin; 5xx (a 524 means the origin is
  // still working) and network errors are unknown outcomes.
  return typeof code === "number" && code >= 400 && code < 500 && code !== 408 && code !== 429;
};

/** Waits between re-reads after an unknown outcome: the save may still be committing. */
export const VERIFY_BACKOFF_MS = [2_000, 5_000, 10_000] as const;
const messageOf = (cause: unknown) =>
  (cause instanceof Error && cause.message ? cause.message : "Something went wrong").replace(
    /\.$/,
    "",
  );

/**
 * Add a repository on the chosen endpoint:
 * - "" (the default): the backend's own Ditto Review endpoint for this workspace;
 * - `DEDICATED_ENDPOINT`: a new endpoint for this repository alone, created
 *   first, and deleted again (a compensating delete) only when the
 *   repository is certainly not saved on it: the backend refused the save
 *   (a 4xx), a re-read after an unknown outcome does not find it there, or
 *   the form went away before the save ran. When the outcome stays unknown
 *   the endpoint is kept, and the error says so;
 * - an endpoint id: that endpoint.
 * Resolves with the saved repository, or null when the form went away.
 */
export async function addRepository(
  deps: AddRepositoryDeps,
  choice: string,
  fullName: string,
  companyId: string,
): Promise<ReviewRepository | null> {
  if (choice !== DEDICATED_ENDPOINT) {
    const endpointId = choice || (await deps.createReviewEndpoint()).id;
    if (!deps.isActive()) return null;
    return deps.save(endpointId);
  }
  const short = fullName.split("/").pop() || fullName;
  let created: { id: string; name: string } | null = null;
  for (let attempt = 1; attempt <= 6 && !created; attempt += 1) {
    try {
      const endpoint = await deps.createEndpoint({
        name: `Ditto Review · ${fullName}`,
        slug: dedicatedSlug(fullName, attempt),
        model: REVIEW_ENDPOINT_MODEL,
        routingMode: "cheap",
        companyId: companyId || undefined,
        kgId: "",
        recallEnabled: false,
        recordEnabled: true,
        recordTrace: false,
        recordAttachments: false,
        contextCompaction: "off",
        speculativeCompaction: "off",
        codeMode: false,
        tools: [],
        providerOptions: { reasoning_effort: "low" },
        spendPeriod: "monthly",
        spendLimitTokens: usdToCredits(REVIEW_ENDPOINT_LIMIT_USD),
      });
      created = { id: endpoint.id, name: endpoint.name || `Ditto Review · ${short}` };
    } catch (cause) {
      // Slug taken: try the next suffix. Anything else (a plan's endpoint
      // limit, say) is the answer.
      if (status(cause) !== 409 || attempt === 6) throw cause;
    }
  }
  const undo = async (reason: string): Promise<never> => {
    try {
      await deps.removeEndpoint(created!.id);
    } catch (cause) {
      throw new AddRepositoryError(
        `${reason} The endpoint ${created!.name} created for it could not be deleted (${messageOf(cause)}): delete it on the Endpoints page.`,
        created!,
      );
    }
    throw new AddRepositoryError(`${reason} The endpoint created for it was deleted again.`);
  };
  if (!deps.isActive()) {
    // Gone before the save: undo quietly, but never hide an endpoint left behind.
    await undo(`${fullName} was not added.`).catch((cause: AddRepositoryError) => {
      if (cause.strandedEndpoint) throw cause;
    });
    return null;
  }
  try {
    return await deps.save(created!.id);
  } catch (cause) {
    const why = reviewSaveProblem(cause).replace(/\.$/, "");
    if (definiteRefusal(cause)) return undo(`${fullName} was not added: ${why}.`);
    // Unknown outcome: the save may have committed, or may still commit (a
    // 524 is the origin still working). Never delete then: re-read with
    // backoff, and keep the endpoint however that ends.
    const sleep = deps.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
    let readError = "";
    for (const wait of VERIFY_BACKOFF_MS) {
      await sleep(wait);
      try {
        const found = await deps.verify(created!.id);
        if (found) return found;
        readError = "";
      } catch (readCause) {
        readError = messageOf(readCause);
      }
    }
    throw new AddRepositoryError(
      `Ditto couldn't confirm whether ${fullName} was saved (${why})${readError ? `, and couldn't check again (${readError})` : ""}. The endpoint ${created!.name} was kept in case it was: reload Ditto Review in a minute. If ${fullName} isn't there, the endpoint is unused; delete it on the Endpoints page.`,
      created!,
    );
  }
}
