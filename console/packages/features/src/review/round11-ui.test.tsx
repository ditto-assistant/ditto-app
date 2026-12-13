import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { cleanText } from "./FindingFeedback";
import {
  activityCsv,
  emptyFindingFilters,
  filterFindings,
  findingLife,
  findingStateFromSearch,
  findingStateToSearch,
  normalizeFinding,
  runActivity,
} from "./model";
import { RolesAccess } from "./RolesAccess";

describe("round 11 flow M6: a run's activity, for managers", () => {
  const finding = normalizeFinding(
    {
      id: "a",
      path: "a.go",
      line: 1,
      body: "b",
      title: "Cents compared to dollars",
      status: "posted",
      postedBy: { name: "Pat Lee" },
      postedAt: "2026-09-28T10:05:00Z",
      dismissed: true,
      dismissedBy: { name: "Jo Park" },
      dismissedAt: "2026-09-28T10:10:00Z",
      dismissReason: "Not a real bug",
      feedback: {
        entries: [
          { name: "=Sam", verdict: "wrong", note: "fine", updatedAt: "2026-09-28T10:07:00Z" },
        ],
      },
    } as never,
    0,
  );
  const run = {
    createdAt: "2026-09-28T10:00:00Z",
    startedAt: "2026-09-28T10:00:05Z",
    finishedAt: "2026-09-28T10:04:00Z",
    trigger: "manual" as const,
    requestedBy: { name: "Pat Lee", kind: "ditto" },
    cancelledBy: undefined,
    status: "completed" as const,
  };
  const attempts = [
    {
      attempt: 1,
      status: "failed",
      startedAt: "2026-09-28T09:50:00Z",
      finishedAt: "2026-09-28T09:55:00Z",
      trigger: "poll",
      cancelledBy: { name: "Jo Park" },
    },
  ];

  it("lists who started, cancelled, posted, gave feedback and dismissed, oldest first", () => {
    const entries = runActivity(run as never, attempts as never, [finding], [{ id: "a" }]);
    expect(entries.map((e) => e.what)).toEqual([
      "Started attempt 1",
      "Cancelled attempt 1",
      "Started attempt 2",
      'Posted "Cents compared to dollars" to the PR',
      'Said "Cents compared to dollars" was wrong: fine',
      'Dismissed "Cents compared to dollars": Not a real bug',
    ]);
    expect(entries[2]!.who).toBe("Pat Lee (in Ditto)");
    expect(entries[5]!.who).toBe("Jo Park");
  });

  it("exports it as a CSV whose text cells can't run as formulas", () => {
    const csv = activityCsv(runActivity(run as never, attempts as never, [finding]));
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("at_utc,who,what");
    expect(lines).toHaveLength(7);
    expect(csv).toContain(`"'=Sam"`);
  });
});

describe("round 11 CTO L4: someone's text can't reverse the text around it", () => {
  it("strips bidirectional controls", () => {
    expect(cleanText("‮RTL‬ ok ⁦x⁩ ‏y")).toBe("RTL ok x y");
    expect(cleanText("plain")).toBe("plain");
  });
});

describe("round 11 CTO H2: roles and access", () => {
  it("says who can see code, spend money and make Ditto push, and what isn't logged yet", () => {
    render(() => <RolesAccess endpointId="ep-1" />);
    const panel = screen.getByTestId("roles-access");
    const text = panel.textContent ?? "";
    expect(text).toContain("See the code in findings");
    expect(text).toContain("No: code blocks are hidden");
    expect(text).toContain("Start, retry or cancel a review");
    expect(text).toContain("Yes (it spends money)");
    expect(text).toContain("GitHub's write permission decides");
    expect(text).toContain("A log of who changed these settings is not available yet.");
    const link = panel.querySelector<HTMLAnchorElement>("a.text-link")!;
    expect(link.getAttribute("href")).toBe(
      "/endpoints/ep-1?tab=access&section=privacy#endpoint-settings-privacy",
    );
    // Posting and dismissing aren't claimed for every backend.
    expect(text).toContain("not on every backend yet");
  });
});

const held = (extra: Record<string, unknown>) =>
  normalizeFinding(
    {
      id: String(extra.id ?? "h"),
      path: "internal/proration/seats.go",
      line: 46,
      startLine: 44,
      title: "Seats are credited twice on downgrade",
      body: "The credit applies per seat.",
      status: "withheld",
      withheldReason: "below_severity",
      verification: { kind: "verified" },
      ...extra,
    } as never,
    0,
  );

describe("round 11: one status function (flow H1/M7, CTO M2)", () => {
  it("dismissed is never open; a summary-linked finding is on the PR; rejections aren't issues", () => {
    expect(findingLife(held({ dismissed: true, status: "posted" }))).toBe("dismissed");
    expect(
      findingLife(held({ commentUrl: "https://github.com/o/r/pull/1#pullrequestreview-9" })),
    ).toBe("summary");
    expect(findingLife(held({ withheldReason: "rejected_by_verifier" }))).toBe("not_issue");
    expect(findingLife(held({}))).toBe("held");
    expect(findingLife(held({ status: "posted" }), { fixed: true })).toBe("fixed");
  });
});

describe("round 11 member L5, flow L3: search by words; filters round-trip the URL", () => {
  it("matches every word in any order", () => {
    const list = [held({ id: "a" }), held({ id: "b", title: "Other", body: "", path: "x.go" })];
    const q = (query: string) =>
      filterFindings(list, { ...emptyFindingFilters(), query }).map((f) => f.id);
    expect(q("seats credit")).toEqual(["a"]);
    expect(q("credit seats downgrade")).toEqual(["a"]);
    expect(q("seats.go:44-46")).toEqual(["a"]);
    expect(q("seats nothing")).toEqual([]);
  });

  it("keeps the dismissed filter and search in the URL", () => {
    const filters = { ...emptyFindingFilters(), dismissed: "only" as const, query: "seats" };
    const search = new URLSearchParams(findingStateToSearch(filters, "file")).toString();
    const back = findingStateFromSearch(`?${search}`);
    expect(back.filters.dismissed).toBe("only");
    expect(back.filters.query).toBe("seats");
    expect(back.sort).toBe("file");
    const dismissedOnly = filterFindings([held({ id: "d", dismissed: true }), held({ id: "o" })], {
      ...emptyFindingFilters(),
      dismissed: "only",
    });
    expect(dismissedOnly.map((f) => f.id)).toEqual(["d"]);
  });
});
