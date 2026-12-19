import { reviewAPI, type ReviewRepository } from "@heyditto/api-client";
import { draftFromRepository, saveBody, settingsConflicts, type SettingsDraft } from "./model";

/**
 * Save one change to a repository read a moment ago (pause, resume, a new
 * endpoint), guarded by backend main's settings revision (#3080): the save
 * carries `ifRevision` whenever the read had one. When someone saved in
 * between (409 `review_settings_conflict`), this is handled as the settings
 * form handles it: their save is the base, and this change is applied on top
 * once, unless they changed the same field to something else, which is
 * refused with the reason and nothing saved.
 */
export async function saveRepositoryChange(
  companyId: string,
  fresh: ReviewRepository,
  change: Partial<SettingsDraft>,
): Promise<ReviewRepository> {
  const send = (from: ReviewRepository) => {
    const current = draftFromRepository(from);
    return reviewAPI.save(companyId, {
      ...saveBody(current, current, { ...current, ...change }),
      ...(from.revision !== undefined ? { ifRevision: from.revision } : {}),
    });
  };
  try {
    return await send(fresh);
  } catch (cause) {
    const refusal = cause as { code?: string; params?: { current?: ReviewRepository } };
    if (refusal?.code !== "review_settings_conflict") throw cause;
    const current = refusal.params?.current;
    if (!current)
      throw new Error("This repository was removed from Ditto Review, so nothing was saved.");
    const before = draftFromRepository(fresh);
    const conflicts = settingsConflicts(
      before,
      { ...before, ...change },
      draftFromRepository(current),
    );
    if (conflicts.length)
      throw new Error(
        `Someone else changed ${conflicts.map((c) => c.label).join(", ")} just now, so this change wasn't saved. Reload to see it.`,
      );
    return send(current);
  }
}
