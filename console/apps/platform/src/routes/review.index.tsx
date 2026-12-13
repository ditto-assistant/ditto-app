import { createFileRoute } from "@tanstack/solid-router";
import { createEffect, on } from "solid-js";
import { useWorkspace } from "@heyditto/console-core";
import { guardedSwitch } from "@heyditto/console-ui";
import {
  REVIEW_TABS,
  ReviewPage,
  type ReviewTab,
  runFiltersFromSearch,
  runFiltersToSearch,
  spendRangeFromSearch,
  spendRangeToSearch,
  useNavigateTo,
} from "@heyditto/console-features";

type ReviewSearch = {
  repo?: string;
  status?: string;
  severity?: string;
  trigger?: string;
  author?: string;
  q?: string;
  /** Spend by repository's range: 7, 30, this-month, last-month or custom (with spendFrom/To). */
  spend?: string;
  spendFrom?: string;
  spendTo?: string;
  /** The workspace (`personal` or a company id): Back and Forward return to it. */
  company?: string;
  /** The overview findings list's view (a compact string): shareable, and Back restores it. */
  fv?: string;
  /** The open tab; Reviews when omitted. */
  tab?: ReviewTab;
};

export const Route = createFileRoute("/review/")({
  // The runs-table filters live in the URL, so a filtered view can be shared,
  // reloaded and reached again with Back.
  validateSearch: (search: Record<string, unknown>): ReviewSearch => ({
    ...runFiltersToSearch(runFiltersFromSearch(search)),
    ...spendRangeToSearch(spendRangeFromSearch(search)),
    ...(typeof search.company === "string" && search.company.trim()
      ? { company: search.company.trim() }
      : {}),
    ...(typeof search.fv === "string" && search.fv ? { fv: search.fv } : {}),
    ...(typeof search.tab === "string" &&
    search.tab !== "reviews" &&
    (REVIEW_TABS as readonly string[]).includes(search.tab)
      ? { tab: search.tab as ReviewTab }
      : {}),
  }),
  component: ReviewOverviewRoute,
});

function ReviewOverviewRoute() {
  const search = Route.useSearch();
  const setSearch = Route.useNavigate();
  const navigate = useNavigateTo();
  const workspace = useWorkspace();
  const here = () => workspace.companyId() || "personal";
  // The workspace is part of the address: a switch is a history entry, so
  // Back returns to the workspace (and role) the reader came from, and the
  // page load's ?company= is kept for a reload or a shared link.
  createEffect(
    on(here, (now, was) => {
      if (search().company === now) return;
      void setSearch({
        search: (prev: ReviewSearch) => ({ ...prev, company: now }),
        replace: was === undefined,
        resetScroll: false,
      });
    }),
  );
  // Back or Forward onto another workspace's entry: switch to it.
  createEffect(
    on(
      () => search().company,
      (wanted) => {
        if (!wanted || wanted === here()) return;
        // The same guard as the switcher: unsaved work asks, and a
        // manager-only confirmation for the old workspace closes. Keep
        // editing puts the address back on this workspace.
        guardedSwitch(
          () =>
            workspace.select?.(
              wanted === "personal" ? { kind: "personal" } : { kind: "company", companyId: wanted },
            ),
          () =>
            void setSearch({
              search: (prev: ReviewSearch) => ({ ...prev, company: here() }),
              replace: true,
              resetScroll: false,
            }),
        );
      },
      { defer: true },
    ),
  );
  return (
    <ReviewPage
      navigate={navigate}
      filters={runFiltersFromSearch(search())}
      // resetScroll: false — a filter change or a keystroke in the search box
      // must not throw the reader back to the top of the page (on a phone the
      // results sit a screen below the filters).
      onFiltersChange={(filters) =>
        void setSearch({
          search: (prev: ReviewSearch) => ({
            ...spendRangeToSearch(spendRangeFromSearch(prev)),
            ...runFiltersToSearch(filters),
            ...(prev.company ? { company: prev.company } : {}),
            ...(prev.fv ? { fv: prev.fv } : {}),
            ...(prev.tab ? { tab: prev.tab } : {}),
          }),
          // A filter choice is a history entry (Back undoes it); typing in the
          // search box replaces, so Back doesn't step through every letter.
          replace: filters.query !== runFiltersFromSearch(search()).query,
          resetScroll: false,
        })
      }
      findingsView={search().fv ?? ""}
      onFindingsViewChange={(fv, options) =>
        void setSearch({
          search: (prev: ReviewSearch) => ({ ...prev, fv: fv || undefined }),
          replace: Boolean(options?.replace),
          resetScroll: false,
        })
      }
      // Omitted: the page opens on Reviews, or on the tab an older #rv-… link names.
      tab={search().tab}
      // A tab is a history entry: Back returns to the tab the reader left.
      onTabChange={(tab) =>
        void setSearch({
          search: (prev: ReviewSearch) => ({ ...prev, tab: tab === "reviews" ? undefined : tab }),
          resetScroll: false,
        })
      }
      spendRange={spendRangeFromSearch(search())}
      onSpendRangeChange={(range) =>
        void setSearch({
          search: (prev: ReviewSearch) => ({
            ...runFiltersToSearch(runFiltersFromSearch(prev)),
            ...spendRangeToSearch(range),
            ...(prev.company ? { company: prev.company } : {}),
            ...(prev.fv ? { fv: prev.fv } : {}),
            ...(prev.tab ? { tab: prev.tab } : {}),
          }),
          replace: true,
          resetScroll: false,
        })
      }
    />
  );
}
