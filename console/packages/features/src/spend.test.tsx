/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type BillingSpend,
  normalizeBillingSpend,
  type OrgSpendControls,
} from "@heyditto/api-client";
import { SpendPage } from "./spend/SpendPage";
import {
  allowancePercent,
  dailySeries,
  overage,
  periodLabel,
  share,
  spendGroups,
  statusNotice,
} from "./spend/model";

const USD = 1_000_000_000;
const mocks = vi.hoisted(() => ({
  spend: vi.fn(),
  orgSpendControls: vi.fn(),
  updateOrgSpendControls: vi.fn(),
}));
const [companyId, setCompanyId] = createSignal("org-1");

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return { ...actual, billingAPI: mocks };
});

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    useAuth: () => ({ user: () => ({ userID: "uid-pat" }) }),
    useWorkspace: () => ({
      companyId,
      activeCompany: () =>
        companyId() ? { id: companyId(), name: "Omni Aura", slug: "omni" } : null,
    }),
  };
});

function bucket(key: string, label: string, credits: number, wallet = 0) {
  return {
    key,
    label,
    creditUnits: credits,
    includedCreditUnits: credits - wallet,
    walletCreditUnits: wallet,
    orgWalletCreditUnits: 0,
    reservedCreditUnits: 0,
    operations: 3,
  };
}

function spend(overrides: Partial<BillingSpend> = {}): BillingSpend {
  const period = {
    start: "2026-11-01T00:00:00Z",
    end: "2026-12-01T00:00:00Z",
    granted: 60 * USD,
    used: 20 * USD,
    reserved: 0,
  };
  return normalizeBillingSpend({
    scope: "company",
    companyId: "org-1",
    status: "active",
    ownerFunded: true,
    viewer: { canManage: true, isFundingOwner: true, restrictedToSelf: false },
    plan: {
      key: "pro",
      name: "Pro",
      version: "v5",
      paidSeats: 5,
      purchaseType: "",
      billingModel: "",
    },
    allowance: { granted: 60 * USD, used: 20 * USD, reserved: 2 * USD, remaining: 38 * USD },
    wallet: { balance: 12 * USD, reserved: 0, available: 12 * USD, debt: 0, paymentHold: false },
    period,
    periods: [period, { ...period, start: "2026-10-01T00:00:00Z", end: "2026-11-01T00:00:00Z" }],
    totals: { ...bucket("", "", 22 * USD, 2 * USD), reservedCreditUnits: 2 * USD },
    days: [{ ...bucket("", "", 22 * USD, 2 * USD), day: "2026-11-03" }],
    byMember: [
      {
        ...bucket("uid-pat", "Pat Lee", 14 * USD),
        kind: "user",
        limitCreditUnits: 15 * USD,
        override: false,
      },
      {
        ...bucket("uid-alex", "Alex Kim", 8 * USD, 2 * USD),
        kind: "user",
        limitCreditUnits: 25 * USD,
        override: true,
      },
    ],
    bySurface: [bucket("gateway-attempt", "Inference API", 22 * USD)],
    byModel: [bucket("openai/gpt-5.2", "", 20 * USD), bucket("", "", 2 * USD)],
    byScope: [bucket("org-1", "Omni Aura", 22 * USD)],
    invoices: [
      {
        invoiceId: "in_1",
        planKey: "pro",
        paidSeats: 5,
        periodStart: "2026-11-01T00:00:00Z",
        periodEnd: "2026-12-01T00:00:00Z",
        appliedAt: "2026-11-01T00:00:00Z",
        amountCents: 12_200,
        refundedCents: 0,
        status: "disputed",
      },
    ],
    purchases: [{ id: 1, cents: 2_500, createdAt: "2026-11-02T00:00:00Z", receiptUrl: "" }],
    creditUnitsPerUSD: USD,
    fundingBlockedReason: "",
    ...overrides,
  });
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(() => (
    <QueryClientProvider client={client}>
      <SpendPage billingPath={(id) => `/orgs/${id}/billing`} />
    </QueryClientProvider>
  ));
}

afterEach(() => {
  cleanup();
  mocks.spend.mockReset();
  mocks.orgSpendControls.mockReset();
  mocks.updateOrgSpendControls.mockReset();
  setCompanyId("org-1");
});

describe("spend model", () => {
  it("fills every UTC day of the period up to now with zeros", () => {
    const series = dailySeries(
      [{ ...bucket("", "", 5), day: "2026-11-02" }],
      {
        start: "2026-11-01T00:00:00Z",
        end: "2026-12-01T00:00:00Z",
        granted: 0,
        used: 0,
        reserved: 0,
      },
      Date.parse("2026-11-04T12:00:00Z"),
    );
    expect(series.map((d) => d.credits)).toEqual([0, 5, 0, 0]);
    expect(series[0]!.day).toBe("2026-11-01");
  });

  it("stops a past period at its exclusive end", () => {
    const series = dailySeries(
      [],
      {
        start: "2026-10-01T00:00:00Z",
        end: "2026-11-01T00:00:00Z",
        granted: 0,
        used: 0,
        reserved: 0,
      },
      Date.parse("2026-11-09T00:00:00Z"),
    );
    expect(series).toHaveLength(31);
    expect(series.at(-1)!.day).toBe("2026-10-31");
  });

  it("labels a period by its last included day", () => {
    expect(periodLabel({ start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" })).toBe(
      "Nov 1 – Nov 30, 2026",
    );
  });

  it("never divides by zero and caps shares at 100", () => {
    expect(share(5, 0)).toBe(0);
    expect(share(150, 100)).toBe(100);
    expect(allowancePercent({ granted: 0, used: 5, reserved: 0, remaining: 0 })).toBe(0);
    expect(allowancePercent({ granted: 100, used: 40, reserved: 10, remaining: 50 })).toBe(50);
  });

  it("counts both wallets as overage", () => {
    expect(overage({ ...bucket("", "", 10, 3), orgWalletCreditUnits: 2 })).toBe(5);
  });

  it("offers the per-workspace view only for a personal plan", () => {
    expect(spendGroups(spend()).map((g) => g.value)).not.toContain("scope");
    expect(spendGroups(spend({ scope: "personal" })).map((g) => g.value)).toContain("scope");
  });

  it("explains every non-active status and puts payment problems first", () => {
    expect(statusNotice(spend())).toBeNull();
    expect(statusNotice(spend({ status: "unfunded" }))?.tone).toBe("coral");
    expect(statusNotice(spend({ status: "legacy" }))?.title).toBe("Prepaid organization credits");
    expect(
      statusNotice(spend({ status: "payment_required", fundingBlockedReason: "payment_hold" }))
        ?.title,
    ).toBe("A payment needs attention");
  });
});

describe("normalizeBillingSpend", () => {
  it("reads a missing or null root as an unavailable report instead of throwing", () => {
    for (const root of [undefined, null, "oops" as never]) {
      const out = normalizeBillingSpend(root);
      expect(out.status).toBe("unavailable");
      expect(out.periods).toEqual([]);
      expect(out.viewer.restrictedToSelf).toBe(false);
    }
  });

  it("drops null rows in every collection instead of rejecting the whole report", () => {
    const out = normalizeBillingSpend({
      periods: [null, { start: "a" }],
      days: [null, { day: "2026-11-01" }],
      byMember: [null, { key: "m" }],
      bySurface: [null, { key: "s" }],
      byModel: [null],
      byScope: [null, { key: "" }],
      invoices: [null, { invoiceId: "in_1", status: "paid" }],
      purchases: [null, { id: 3 }],
      viewer: null,
    } as never);
    expect(out.periods.map((p) => p.start)).toEqual(["a"]);
    expect(out.days.map((d) => d.day)).toEqual(["2026-11-01"]);
    expect(out.byMember.map((m) => m.key)).toEqual(["m"]);
    expect(out.bySurface).toHaveLength(1);
    expect(out.byModel).toEqual([]);
    expect(out.byScope).toHaveLength(1);
    expect(out.invoices.map((i) => i.status)).toEqual(["paid"]);
    expect(out.purchases.map((p) => p.id)).toEqual([3]);
  });

  it("drops array rows and array objects instead of inventing default rows", () => {
    // typeof [] === "object": an array must not pass as a row or as a nested object.
    const out = normalizeBillingSpend({
      periods: [[]],
      days: [[1, 2]],
      byMember: [[]],
      bySurface: [[]],
      byModel: [["x"], { key: "m" }],
      byScope: [[]],
      invoices: [[], { invoiceId: "in_ok", status: "paid" }],
      purchases: [[]],
      plan: [],
      allowance: [],
      wallet: [],
      period: [],
      viewer: [],
      totals: [],
    } as never);
    expect(out.periods).toEqual([]);
    expect(out.days).toEqual([]);
    expect(out.byMember).toEqual([]);
    expect(out.bySurface).toEqual([]);
    expect(out.byModel.map((b) => b.key)).toEqual(["m"]);
    expect(out.byScope).toEqual([]);
    expect(out.invoices.map((i) => i.invoiceId)).toEqual(["in_ok"]);
    expect(out.purchases).toEqual([]);
    expect(out.plan).toBeNull();
    expect(out.allowance).toBeNull();
    expect(out.wallet).toBeNull();
    expect(out.period).toBeNull();
    expect(normalizeBillingSpend([] as never).status).toBe("unavailable");
  });

  it("never shows an invoice it cannot read as paid", () => {
    const out = normalizeBillingSpend({
      invoices: [{ status: "voided_by_future_backend" }, {}, { status: "refunded" }],
    } as never);
    expect(out.invoices.map((i) => i.status)).toEqual(["unknown", "unknown", "refunded"]);
  });

  it("fills defaults and rejects unknown statuses", () => {
    const out = normalizeBillingSpend({
      status: "bogus" as never,
      invoices: [{ status: "x" } as never],
    });
    expect(out.status).toBe("unavailable");
    expect(out.scope).toBe("personal");
    expect(out.invoices[0]!.status).toBe("unknown");
    expect(out.byMember).toEqual([]);
    expect(out.allowance).toBeNull();
  });
});

describe("SpendPage", () => {
  it("shows the plan, allowance, member caps and invoice status for the funding owner", async () => {
    mocks.spend.mockResolvedValue(spend());
    mount();
    await screen.findByText("Plan and allowance");
    expect(mocks.spend).toHaveBeenCalledWith("org-1", 0);
    expect(screen.getByText("Pro")).toBeTruthy();
    expect(
      screen
        .getByRole("meter", { name: "Organization monthly cap spent" })
        .getAttribute("aria-valuenow"),
    ).toBe("37");
    const table = screen.getByTestId("spend-breakdown");
    expect(table.querySelector("th")?.textContent).toBe("Member");
    expect(table.textContent).toContain("Alex Kim");
    expect(table.textContent).toContain("Monthly cap");
    expect(table.textContent).toContain("custom");
    expect(screen.getByTestId("spend-invoices").textContent).toContain("Disputed");
    expect(screen.getByTestId("spend-purchases")).toBeTruthy();
  });

  it("shows settled usage as the percentage while the meter includes held work", async () => {
    // 20 used + 2 held of 60: the text says 33% (matching the solid bar),
    // the meter's value is 37% (spent or held).
    mocks.spend.mockResolvedValue(spend());
    mount();
    const meter = await screen.findByRole("meter", { name: "Organization monthly cap spent" });
    expect(meter.textContent).toContain("(33%)");
    expect(meter.textContent).toContain("cap used");
    expect(meter.getAttribute("aria-valuenow")).toBe("37");
    expect(meter.textContent).toContain("Held for work in progress");
  });

  it("labels a personal allowance as included usage, not a cap", async () => {
    mocks.spend.mockResolvedValue(spend({ scope: "personal", ownerFunded: false }));
    mount();
    const meter = await screen.findByRole("meter", { name: "Included usage spent" });
    expect(meter.textContent).not.toContain("cap used");
  });

  it("shows an unreadable invoice status as unavailable, never as paid", async () => {
    const base = spend();
    mocks.spend.mockResolvedValue({
      ...base,
      invoices: [{ ...base.invoices[0]!, status: "unknown" }],
    });
    mount();
    const invoices = await screen.findByTestId("spend-invoices");
    expect(invoices.textContent).toContain("Status unavailable");
    expect(invoices.textContent).not.toContain("Paid");
  });

  it("names a model-less bucket instead of showing an empty row", async () => {
    mocks.spend.mockResolvedValue(spend());
    mount();
    await screen.findByText("Breakdown");
    fireEvent.click(screen.getByRole("button", { name: "By model" }));
    await waitFor(() =>
      expect(screen.getByTestId("spend-breakdown").textContent).toContain(
        "Not attributed to a model",
      ),
    );
  });

  it("tells a member they see only their own spend and hides payments", async () => {
    mocks.spend.mockResolvedValue(
      spend({
        viewer: { canManage: false, isFundingOwner: false, restrictedToSelf: true },
        invoices: [],
        purchases: [],
        wallet: null,
      }),
    );
    mount();
    await screen.findByText("Your own spend");
    expect(screen.queryByText("Invoices and payments")).toBeNull();
    expect(screen.queryByTestId("spend-wallet")).toBeNull();
  });

  it("tells an admin why the owner's invoices are not listed", async () => {
    mocks.spend.mockResolvedValue(
      spend({
        viewer: { canManage: true, isFundingOwner: false, restrictedToSelf: false },
        invoices: [],
      }),
    );
    mount();
    await screen.findByText(/only they see them here/);
  });

  it("sends a prepaid organization to Billing instead of empty charts", async () => {
    mocks.spend.mockResolvedValue(
      spend({ status: "legacy", ownerFunded: false, period: null, periods: [], allowance: null }),
    );
    mount();
    await screen.findByText("Prepaid organization credits");
    expect(screen.getByRole("link", { name: "Open Billing" }).getAttribute("href")).toBe(
      "/orgs/org-1/billing",
    );
    expect(screen.queryByText("Breakdown")).toBeNull();
  });

  it("asks for an earlier period and starts over at the current one in another workspace", async () => {
    mocks.spend.mockImplementation((id: string) =>
      Promise.resolve(spend({ scope: id ? "company" : "personal", companyId: id })),
    );
    mount();
    const select = (await screen.findByLabelText("Billing period")) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "1" } });
    await waitFor(() => expect(mocks.spend).toHaveBeenCalledWith("org-1", 1));
    setCompanyId("");
    await waitFor(() => expect(mocks.spend).toHaveBeenCalledWith("", 0));
    await screen.findByText("Your account");
  });
});

describe("organization monthly spending limit editor", () => {
  it("saves and clears an explicit owner limit through the org billing API", async () => {
    const controls: OrgSpendControls = {
      ownerFunded: true,
      ownerUID: "uid-pat",
      orgLimitCreditUnits: 60 * USD,
      orgLimitAutomatic: true,
      defaultMemberLimitCreditUnits: 15 * USD,
      defaultMemberLimitAutomatic: true,
      members: [
        {
          userUID: "uid-pat",
          limitCreditUnits: 60 * USD,
          usedCreditUnits: 15 * USD,
          override: false,
          inheritsOrgLimit: true,
        },
      ],
    };
    mocks.spend.mockResolvedValue(spend());
    mocks.orgSpendControls.mockResolvedValue(controls);
    mocks.updateOrgSpendControls
      .mockResolvedValueOnce({
        ...controls,
        members: [
          {
            ...controls.members[0]!,
            override: true,
            limitCreditUnits: 17_239_509_217,
            inheritsOrgLimit: false,
          },
        ],
      })
      .mockResolvedValueOnce({
        ...controls,
        members: [
          { ...controls.members[0]!, override: true, limitCreditUnits: 0, inheritsOrgLimit: false },
        ],
      })
      .mockResolvedValueOnce(controls);
    mount();

    const summary = await screen.findByText("Manage spending limits");
    expect(mocks.orgSpendControls).not.toHaveBeenCalled();
    const details = summary.closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    fireEvent.change(await screen.findByLabelText("Individual member"), {
      target: { value: "uid-pat" },
    });
    fireEvent.change(screen.getByLabelText("Individual member limit"), {
      target: { value: "custom" },
    });
    fireEvent.input(screen.getByLabelText("Individual member monthly limit (USD)"), {
      target: { value: "17.239509217" },
    });
    const saveMemberLimit = screen.getByRole("button", { name: "Save individual member limit" });
    fireEvent.click(saveMemberLimit);
    await waitFor(() =>
      expect(mocks.updateOrgSpendControls).toHaveBeenCalledWith("org-1", {
        memberLimits: [{ userUID: "uid-pat", limitCreditUnits: 17_239_509_217 }],
      }),
    );
    await waitFor(() =>
      expect((screen.getByLabelText("Individual member limit") as HTMLSelectElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.input(screen.getByLabelText("Individual member monthly limit (USD)"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save individual member limit" }));
    await waitFor(() =>
      expect(mocks.updateOrgSpendControls).toHaveBeenCalledWith("org-1", {
        memberLimits: [{ userUID: "uid-pat", limitCreditUnits: 0 }],
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save individual member limit" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    fireEvent.change(screen.getByLabelText("Individual member limit"), {
      target: { value: "inherit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save individual member limit" }));
    await waitFor(() =>
      expect(mocks.updateOrgSpendControls).toHaveBeenLastCalledWith("org-1", {
        memberLimits: [{ userUID: "uid-pat", limitCreditUnits: null }],
      }),
    );
    await waitFor(() =>
      expect((screen.getByLabelText("Organization limit") as HTMLSelectElement).disabled).toBe(
        false,
      ),
    );

    details.open = false;
    fireEvent(details, new Event("toggle"));
    let finishRefresh!: (value: OrgSpendControls) => void;
    mocks.orgSpendControls.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRefresh = resolve;
      }),
    );
    details.open = true;
    fireEvent(details, new Event("toggle"));
    const orgLimit = (await screen.findByLabelText("Organization limit")) as HTMLSelectElement;
    await waitFor(() => expect(orgLimit.disabled).toBe(true));
    finishRefresh({
      ...controls,
      orgLimitAutomatic: false,
      orgLimitCreditUnits: 50 * USD,
    });
    await waitFor(() => expect(orgLimit.disabled).toBe(false));
    expect(orgLimit.value).toBe("custom");
    expect(
      (screen.getByLabelText("Organization monthly limit (USD)") as HTMLInputElement).value,
    ).toBe("50");
  });

  it("uses the saved member limit when the API has no role-default metadata", async () => {
    mocks.spend.mockResolvedValue(spend());
    mocks.orgSpendControls.mockResolvedValue({
      ownerFunded: true,
      ownerUID: "uid-pat",
      orgLimitCreditUnits: 60 * USD,
      orgLimitAutomatic: true,
      defaultMemberLimitCreditUnits: 15 * USD,
      defaultMemberLimitAutomatic: true,
      members: [
        {
          userUID: "uid-pat",
          limitCreditUnits: 15 * USD,
          usedCreditUnits: 15 * USD,
          override: false,
        },
      ],
    });
    mount();
    const details = (await screen.findByText("Manage spending limits")).closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    fireEvent.change(await screen.findByLabelText("Individual member"), {
      target: { value: "uid-pat" },
    });
    const limit = (await screen.findByLabelText("Individual member limit")) as HTMLSelectElement;
    expect(limit.selectedOptions[0]?.text).toBe("Use role default");
    fireEvent.change(limit, { target: { value: "custom" } });
    expect(
      (screen.getByLabelText("Individual member monthly limit (USD)") as HTMLInputElement).value,
    ).toBe("15");
  });

  it("does not offer editing to an admin who is not the funding owner", async () => {
    mocks.spend.mockResolvedValue(
      spend({
        viewer: { canManage: true, isFundingOwner: false, restrictedToSelf: false },
      }),
    );
    mount();
    await screen.findByRole("heading", { name: "Plan and allowance" });
    expect(screen.queryByText("Manage spending limits")).toBeNull();
    expect(mocks.orgSpendControls).not.toHaveBeenCalled();
  });
});
