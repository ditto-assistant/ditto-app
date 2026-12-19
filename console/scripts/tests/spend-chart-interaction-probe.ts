import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";

const base = process.env.IMPACT_BASE_URL || "http://localhost:3250";
const out = process.env.QA_OUTPUT_DIR || "/tmp/unovis-spend-interactions";
mkdirSync(out, { recursive: true });

type Row = { period: string; spend: string; requests: string };
type PlotPoint = { x: number; y: number; element: string };

async function openRange(page: Page, label: string, expectedPoints: number) {
  await page.goto(base + "/?scenario=org-owner&company=personal");
  await page.getByRole("button", { name: label }).click();
  await page.waitForFunction(
    (count) => document.querySelector(".impact-chart")?.getAttribute("data-point-count") === count,
    String(expectedPoints),
  );
}

async function rows(page: Page): Promise<Row[]> {
  const response = await page.request.get(
    new URL(
      "/api/v5/developer/overview?days=30",
      process.env.IMPACT_API_BASE_URL || "http://localhost:3450",
    ).href,
    { headers: { Cookie: "sim_scenario=org-owner" } },
  );
  const data = await response.json();
  const end = new Date(data.generatedAt);
  end.setUTCHours(0, 0, 0, 0);
  return Array.from({ length: 31 }, (_, index) => {
    const at = end.getTime() - (30 - index) * 86400000;
    const matches = data.timeline.filter(
      (r: { at: string }) => r.at.slice(0, 10) === new Date(at).toISOString().slice(0, 10),
    );
    return {
      period: new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
        timeZoneName: "short",
      }).format(at),
      spend: new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
        matches.reduce((sum: number, r: { spend: number }) => sum + r.spend, 0),
      ),
      requests: String(
        matches.reduce((sum: number, r: { requests: number }) => sum + r.requests, 0),
      ),
    };
  });
}

async function plotPoint(page: Page, index: number, count: number): Promise<PlotPoint> {
  return page.locator(".impact-chart").evaluate(
    (chart, args) => {
      const chartRect = chart.getBoundingClientRect();
      const dataPath = Array.from(chart.querySelectorAll("svg path")).find((path) => {
        const rect = path.getBoundingClientRect();
        return rect.width > chartRect.width * 0.5 && rect.height > chartRect.height * 0.5;
      });
      if (!dataPath) throw new Error("missing chart data path");
      const plot = dataPath.getBoundingClientRect();
      const x = plot.left + (plot.width * args.index) / Math.max(1, args.count - 1);
      const y = chartRect.top + 85;
      const element = document.elementFromPoint(x, y);
      return {
        x,
        y,
        element: [element?.tagName, element?.getAttribute("class")].filter(Boolean).join("."),
      };
    },
    { index, count },
  );
}

async function assertHoverMatches(page: Page, row: Row, point: PlotPoint) {
  row.period = row.period.replace(" at UTC", ", UTC");
  if (!/^(svg|path|line|g)/i.test(point.element)) {
    throw new Error("plot coordinate does not hit chart SVG: " + JSON.stringify(point));
  }
  await page.mouse.move(point.x, point.y);
  const expectedSpend = row.spend + " spent";
  const expectedRequests = Number(row.requests).toLocaleString("en-US") + " requests";
  await page
    .waitForFunction(
      ({ period, spend, requests }) => {
        const tooltip = document.querySelector(".impact-chart-tooltip")?.textContent ?? "";
        return tooltip.includes(period) && tooltip.includes(spend) && tooltip.includes(requests);
      },
      { period: row.period, spend: expectedSpend, requests: expectedRequests },
      { timeout: 5000 },
    )
    .catch(async (error) => {
      console.log({ row, actual: await page.locator(".impact-chart-tooltip").allTextContents() });
      throw error;
    });
  const tooltip = (await page.locator(".impact-chart-tooltip").textContent())?.replace(/\s+/g, " ");
  const status = (await page.locator(".impact-chart-block [role=status]").textContent())?.replace(
    /\s+/g,
    " ",
  );
  if (!tooltip.includes(row.period) || !tooltip.includes(expectedSpend)) {
    throw new Error(
      "tooltip did not match hovered bucket: " + JSON.stringify({ row, point, tooltip }),
    );
  }
  if (!tooltip.includes(expectedRequests)) {
    throw new Error("tooltip missed request count: " + JSON.stringify({ row, point, tooltip }));
  }
  if (!status.includes(row.period) || !status.includes(row.spend)) {
    throw new Error(
      "status did not follow hovered bucket: " + JSON.stringify({ row, point, status }),
    );
  }
  return { tooltip, status };
}

async function assertStatusMatches(page: Page, row: Row) {
  row.period = row.period.replace(" at UTC", ", UTC");
  const status = (await page.locator(".impact-chart-block [role=status]").textContent())?.replace(
    /\s+/g,
    " ",
  );
  if (!status.includes(row.period) || !status.includes(row.spend)) {
    throw new Error("status did not match selected bucket: " + JSON.stringify({ row, status }));
  }
  return status;
}

async function checkRanges(page: Page) {
  const rangeExpectations = [
    ["24 hours", 25],
    ["7 days", 8],
    ["30 days", 31],
  ] as const;
  for (const [label, count] of rangeExpectations) await openRange(page, label, count);
}

async function exerciseDesktop(page: Page) {
  await checkRanges(page);

  await openRange(page, "30 days", 31);
  const tableRows = await rows(page);
  if (tableRows.length !== 31) {
    throw new Error("expected 31 daily rows: " + JSON.stringify({ rows: tableRows.length }));
  }

  const firstIndex = 11;
  const secondIndex = 21;
  const firstPoint = await plotPoint(page, firstIndex, tableRows.length);
  const secondPoint = await plotPoint(page, secondIndex, tableRows.length);
  const first = await assertHoverMatches(page, tableRows[firstIndex], firstPoint);
  const second = await assertHoverMatches(page, tableRows[secondIndex], secondPoint);
  if (first.tooltip === second.tooltip || first.status === second.status) {
    throw new Error("hover did not move to a distinct bucket");
  }
  if (first.tooltip.includes(tableRows.at(-1)!.period)) {
    throw new Error("first hover stayed pinned to the last bucket");
  }

  await page.locator(".impact-chart").focus();
  await page.keyboard.press("ArrowLeft");
  const keyboardStatus = await assertStatusMatches(page, tableRows[secondIndex - 1]);
  if (!keyboardStatus.includes(tableRows[secondIndex - 1].period)) {
    throw new Error(
      "keyboard selection did not move from hovered bucket: " +
        JSON.stringify({ expected: tableRows[secondIndex - 1], keyboardStatus }),
    );
  }

  await assertHoverMatches(
    page,
    tableRows[firstIndex],
    await plotPoint(page, firstIndex, tableRows.length),
  );
  await page.screenshot({ path: out + "/spend-interaction-desktop.png", fullPage: true });
}

async function exerciseMobile(page: Page) {
  await checkRanges(page);

  await openRange(page, "30 days", 31);
  await page.locator(".impact-chart").scrollIntoViewIfNeeded();
  const tableRows = await rows(page);
  const targetIndex = 14;
  const point = await plotPoint(page, targetIndex, tableRows.length);
  await page.touchscreen.tap(point.x, point.y);
  await assertStatusMatches(page, tableRows[targetIndex]);

  const chartBox = await page.locator(".impact-chart").boundingBox();
  if (!chartBox) throw new Error("missing mobile chart box");
  await page.touchscreen.tap(
    chartBox.x + chartBox.width * 0.55,
    chartBox.y + chartBox.height * 0.45,
  );
  await page.screenshot({
    path: out + "/spend-interaction-mobile-reduced-motion.png",
    fullPage: true,
  });
}

const browser = await chromium.launch({ channel: "chrome" });
try {
  const desktop = await browser.newContext({
    reducedMotion: "no-preference",
    viewport: { width: 1440, height: 1000 },
  });
  await exerciseDesktop(await desktop.newPage());
  await desktop.close();

  const mobile = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
    viewport: { width: 390, height: 900 },
  });
  await exerciseMobile(await mobile.newPage());
  await mobile.close();

  console.log(
    JSON.stringify({
      ranges: ["24 hours", "7 days", "30 days"],
      hoverBucketsCheckedPerViewport: 2,
      keyboard: true,
      reducedMotion: true,
      mobile: true,
      screenshots: out,
      failures: 0,
    }),
  );
} finally {
  await browser.close();
}
