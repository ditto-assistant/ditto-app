import type { DeveloperOverview } from "@heyditto/api-client";
import { VisHeatmap, VisSingleContainer, VisTooltip } from "@unovis/solid";
import { Sizing } from "@unovis/ts";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  untrack,
} from "solid-js";
import { Portal } from "solid-js/web";

type ActivityDay = {
  date: string;
  requests: number;
  isFuture: boolean;
};

const dayMs = 86400000;
const weekdays = ["", "Mon", "", "Wed", "", "Fri", ""];

const number = (n: number) => new Intl.NumberFormat("en-US").format(n);

function utcDay(date: string | number | Date) {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function formatFullDate(date: string) {
  return new Date(date + "T00:00:00Z").toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatMonth(date: string) {
  return new Date(date + "T00:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
}

function dayAsDate(day: ActivityDay) {
  return new Date(day.date + "T00:00:00Z");
}

export function createYearActivityDays(
  activity: DeveloperOverview["activity"],
  generatedAt: string,
  count = 365,
): ActivityDay[] {
  const end = utcDay(generatedAt);
  const requests = new Map(activity.map((day) => [day.date, day.requests]));

  return Array.from({ length: count }, (_, i) => {
    const date = new Date(end.getTime() - (count - 1 - i) * dayMs).toISOString().slice(0, 10);
    return {
      date,
      requests: requests.get(date) ?? 0,
      isFuture: false,
    };
  });
}

export function describeActivityDay(day: ActivityDay) {
  const base = `${formatFullDate(day.date)}. ${number(day.requests)} ${
    day.requests === 1 ? "request" : "requests"
  }.`;
  if (day.isFuture) return base + " Future date.";
  if (day.requests === 0) return base + " No recorded requests.";
  return base + " Recorded router activity.";
}

export function createThresholds(days: ActivityDay[]) {
  const active = [...new Set(days.map((day) => day.requests).filter(Boolean))].sort(
    (a, b) => a - b,
  );
  if (!active.length) return [1, 2, 3, 4];
  const at = (ratio: number) =>
    active[Math.min(active.length - 1, Math.floor((active.length - 1) * ratio))]!;
  const candidates = [active[0]!, at(0.35), at(0.6), at(0.82)];
  return [...new Set(candidates)].sort((a, b) => a - b);
}

export function createActivityLegendBins(thresholds: number[]) {
  const activeThresholds = [...new Set(thresholds.filter((threshold) => threshold > 0))]
    .sort((a, b) => a - b)
    .slice(0, 4);
  return [
    { level: 0, label: "0" },
    ...activeThresholds.map((threshold, index) => ({
      level: index + 1,
      label: `${number(threshold)}+`,
      threshold,
    })),
  ];
}

export function intensityFor(day: ActivityDay, thresholds: number[]) {
  if (day.isFuture) return 0;
  if (!day.requests) return 0;
  let level = 0;
  for (const bin of createActivityLegendBins(thresholds)) {
    if ("threshold" in bin && day.requests >= bin.threshold) level = bin.level;
  }
  return level;
}

function ActivityDayDetail(props: { day: ActivityDay }) {
  return (
    <>
      <strong>{formatFullDate(props.day.date)}</strong>
      <span
        class="impact-day-status"
        data-status={props.day.isFuture ? "future" : props.day.requests ? "active" : "empty"}
      >
        {props.day.isFuture
          ? "Future date"
          : props.day.requests
            ? "Recorded activity"
            : "No recorded requests"}
      </span>
      <dl>
        <div>
          <dt>Requests</dt>
          <dd>{number(props.day.requests)}</dd>
        </div>
        <div>
          <dt>UTC date</dt>
          <dd>{props.day.date}</dd>
        </div>
      </dl>
      <p>
        {props.day.requests === 0 && !props.day.isFuture
          ? "Zero days mean no recorded router requests for this UTC date."
          : "Daily values use UTC calendar boundaries from recorded router requests."}
      </p>
    </>
  );
}

function CalendarLegend(props: { thresholds: number[] }) {
  const bins = createMemo(() => createActivityLegendBins(props.thresholds));
  return (
    <div class="impact-calendar-legend" aria-label="Activity intensity scale">
      <span>Less</span>
      <For each={bins()}>
        {(bin) => (
          <span
            class="impact-calendar-swatch"
            data-level={bin.level}
            aria-label={bin.label + " requests"}
          />
        )}
      </For>
      <span>More</span>
    </div>
  );
}

function ActivityPopover(props: {
  id: string;
  day: ActivityDay;
  position: { top: number; left: number };
}) {
  return (
    <aside
      id={props.id}
      class="impact-day-popover"
      role="dialog"
      aria-label={formatFullDate(props.day.date)}
      style={{ top: props.position.top + "px", left: props.position.left + "px" }}
    >
      <ActivityDayDetail day={props.day} />
    </aside>
  );
}

function RovingDayLayer(props: {
  days: ActivityDay[];
  offset: number;
  detailId: string;
  selectedIndex: number | null;
  focusedIndex: number;
  pinned: boolean;
  setSelectedIndex: (index: number | null) => void;
  setFocusedIndex: (index: number) => void;
  setPinned: (pinned: boolean) => void;
  positionPopover: (index: number) => void;
  dismiss: () => void;
  onKeyDown: (event: KeyboardEvent, index: number) => void;
}) {
  function openDay(index: number, nextPinned = false) {
    props.setFocusedIndex(index);
    props.setPinned(nextPinned);
    props.setSelectedIndex(index);
    props.positionPopover(index);
  }

  function dismiss() {
    props.dismiss();
  }

  function onKeyDown(event: KeyboardEvent, index: number) {
    if (event.key === "Escape") {
      dismiss();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openDay(index, true);
      return;
    }
    props.onKeyDown(event, index);
  }

  return (
    <div
      class="impact-calendar-hitlayer"
      onFocusOut={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) props.dismiss();
      }}
    >
      <For each={Array.from({ length: props.offset })}>
        {() => <span class="impact-calendar-spacer" aria-hidden="true" />}
      </For>
      <For each={props.days}>
        {(day, getIndex) => (
          <button
            type="button"
            class="impact-calendar-hit"
            data-day-index={getIndex()}
            data-date={day.date}
            data-requests={day.requests}
            aria-pressed={props.selectedIndex === getIndex()}
            aria-describedby={props.selectedIndex === getIndex() ? props.detailId : undefined}
            aria-label={describeActivityDay(day)}
            tabIndex={props.focusedIndex === getIndex() ? 0 : -1}
            onPointerEnter={() => openDay(getIndex())}
            onPointerLeave={(event) => {
              if (
                !props.pinned &&
                props.selectedIndex === getIndex() &&
                document.activeElement !== event.currentTarget
              )
                props.dismiss();
            }}
            onFocus={() => openDay(getIndex(), props.pinned)}
            onClick={() => openDay(getIndex(), true)}
            onKeyDown={(event) => onKeyDown(event, getIndex())}
          />
        )}
      </For>
    </div>
  );
}

export function YearActivityCalendar(props: {
  activity: DeveloperOverview["activity"];
  generatedAt: string;
  windowDays: 7 | 30;
}) {
  let root: HTMLDivElement | undefined;
  let unovisRoot: HTMLDivElement | undefined;
  const days = createMemo(() =>
    createYearActivityDays(props.activity, props.generatedAt, props.windowDays),
  );
  const thresholds = createMemo(() => createThresholds(days()));
  const [selectedIndex, setSelectedIndex] = createSignal<number | null>(null);
  const [focusedIndex, setFocusedIndex] = createSignal(days().length - 1);
  const [pinned, setPinned] = createSignal(false);
  const [position, setPosition] = createSignal({ top: 0, left: 0 });
  const selected = createMemo(() => {
    const index = selectedIndex();
    return index === null ? null : (days()[index] ?? null);
  });
  const detailId = "activity-day-detail";
  const rows = () => (props.windowDays === 7 ? 1 : 7);
  const offset = createMemo(() => (rows() === 1 ? 0 : dayAsDate(days()[0]!).getUTCDay()));
  const columns = createMemo(() => Math.ceil((days().length + offset()) / rows()));
  const [reduced, setReduced] = createSignal(true);
  const range = createMemo(() => `${days()[0]?.date}:${days().length}`);
  createEffect(() => {
    range();
    dismiss();
    setFocusedIndex(untrack(days).length - 1);
    alignUnovisHitLayer();
  });

  function positionPopover(index: number) {
    requestAnimationFrame(() => {
      const target = root?.querySelector<HTMLElement>(`[data-day-index="${index}"]`);
      const popover = document.getElementById(detailId);
      if (!target || !popover) return;
      const rect = target.getBoundingClientRect();
      const box = popover.getBoundingClientRect();
      const gap = 8;
      const margin = 10;
      const left = Math.min(
        window.innerWidth - box.width - margin,
        Math.max(margin, rect.left + rect.width / 2 - box.width / 2),
      );
      const below = rect.bottom + gap;
      const top =
        below + box.height <= window.innerHeight - margin
          ? below
          : Math.max(margin, rect.top - box.height - gap);
      setPosition({ top, left });
    });
  }

  function dismiss() {
    setPinned(false);
    setSelectedIndex(null);
  }

  function openDay(index: number, nextPinned = false) {
    setFocusedIndex(index);
    setPinned(nextPinned);
    setSelectedIndex(index);
    positionPopover(index);
  }

  function moveFocus(delta: number, index: number) {
    const next = Math.max(0, Math.min(days().length - 1, index + delta));
    root?.querySelector<HTMLElement>(`[data-day-index="${next}"]`)?.focus();
    openDay(next);
  }

  function onGridKeyDown(event: KeyboardEvent, index: number) {
    const moves: Record<string, number> = {
      ArrowLeft: -rows(),
      ArrowRight: rows(),
      ArrowUp: -1,
      ArrowDown: 1,
      Home: -index,
      End: days().length - 1 - index,
    };
    if (event.key === "Escape") {
      dismiss();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openDay(index, true);
      return;
    }
    if (event.key in moves) {
      event.preventDefault();
      moveFocus(moves[event.key], index);
    }
  }

  createEffect(() => {
    const current = selectedIndex();
    if (current !== null) positionPopover(current);
  });

  function alignUnovisHitLayer() {
    if (!unovisRoot) return;
    requestAnimationFrame(() => {
      const firstCell = unovisRoot?.querySelector<SVGPathElement>('svg path[class*="-cell"]');
      const firstHit = unovisRoot?.querySelector<HTMLElement>(".impact-calendar-hit");
      if (!unovisRoot || !firstCell || !firstHit) return;
      const cell = firstCell.getBoundingClientRect();
      const hit = firstHit.getBoundingClientRect();
      const computed = getComputedStyle(unovisRoot);
      const currentLeft = Number.parseFloat(
        unovisRoot.style.getPropertyValue("--impact-unovis-hit-left") ||
          computed.getPropertyValue("--impact-unovis-hit-left") ||
          "0",
      );
      const currentTop = Number.parseFloat(
        unovisRoot.style.getPropertyValue("--impact-unovis-hit-top") ||
          computed.getPropertyValue("--impact-unovis-hit-top") ||
          "0",
      );
      const nextLeft = currentLeft + cell.left - hit.left;
      const nextTop = currentTop + cell.top - hit.top;
      unovisRoot.style.setProperty("--impact-unovis-hit-left", nextLeft + "px");
      unovisRoot.style.setProperty("--impact-unovis-hit-top", nextTop + "px");
    });
  }

  onMount(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const motion = () => setReduced(media.matches);
    motion();
    media.addEventListener("change", motion);
    onCleanup(() => media.removeEventListener("change", motion));
    const observer = new ResizeObserver(alignUnovisHitLayer);
    if (unovisRoot) observer.observe(unovisRoot);
    onCleanup(() => observer.disconnect());
    const onPointerDown = (event: PointerEvent) => {
      const popover = document.getElementById(detailId);
      const target = event.target as Node;
      if (!root?.contains(target) && !popover?.contains(target)) dismiss();
    };
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    const onResize = () => {
      alignUnovisHitLayer();
      const current = selectedIndex();
      if (current !== null) positionPopover(current);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onDocumentKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    alignUnovisHitLayer();
    void document.fonts?.ready.then(alignUnovisHitLayer);
    onCleanup(() => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onDocumentKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    });
  });

  return (
    <div
      class="impact-calendar-panel impact-calendar-compact"
      data-testid="activity-calendar-unovis"
      data-window-days={props.windowDays}
      ref={(node) => (root = node)}
      style={{
        "--impact-calendar-cell": "36px",
        "--impact-calendar-gap": "8px",
        "--activity-rows": rows(),
        "--impact-calendar-width": columns() * 44 + 36 + "px",
      }}
    >
      <div class="impact-calendar-scroll">
        <div
          class="impact-unovis-calendar"
          ref={(node) => (unovisRoot = node)}
          style={{ height: rows() * 44 + 48 + "px" }}
        >
          <VisSingleContainer
            data={days()}
            sizing={Sizing.Extend}
            width={columns() * 44 + 32}
            height={rows() * 44 + 48}
            duration={reduced() ? 0 : 180}
            margin={{ top: 8, right: 0, bottom: 8, left: 0 }}
          >
            <VisHeatmap
              data={days()}
              value={(day: ActivityDay) => day.requests || undefined}
              color={(day: ActivityDay) =>
                `var(--impact-calendar-level-${intensityFor(day, thresholds())})`
              }
              numRows={rows()}
              offset={offset()}
              cellSize={36}
              cellPadding={8}
              cellCornerRadius={4}
              duration={reduced() ? 0 : 180}
              columnLabel={(column: number) => {
                const day = days()[Math.max(0, column * rows() - offset())];
                return day ? formatMonth(day.date) + " " + dayAsDate(day).getUTCDate() : "";
              }}
              rowLabel={(row: number) => (rows() === 1 ? "" : (weekdays[row] ?? ""))}
            />
            <VisTooltip />
          </VisSingleContainer>
          <RovingDayLayer
            days={days()}
            offset={offset()}
            detailId={detailId}
            selectedIndex={selectedIndex()}
            focusedIndex={focusedIndex()}
            pinned={pinned()}
            setSelectedIndex={setSelectedIndex}
            setFocusedIndex={setFocusedIndex}
            setPinned={setPinned}
            positionPopover={positionPopover}
            dismiss={dismiss}
            onKeyDown={onGridKeyDown}
          />
        </div>
      </div>
      <div class="impact-axis impact-calendar-axis">
        <span>Last {props.windowDays} days</span>
        <CalendarLegend thresholds={thresholds()} />
      </div>
      <Show when={selected()}>
        {(day) => (
          <Portal>
            <ActivityPopover id={detailId} day={day()} position={position()} />
          </Portal>
        )}
      </Show>
    </div>
  );
}

/** Unknown legacy age uses the compact week until authoritative data is available. */
export function activityWindowDays(
  createdAt: string | null | undefined,
  generatedAt: string,
): 7 | 30 {
  if (!createdAt) return 7;
  const age = Date.parse(generatedAt) - Date.parse(createdAt);
  return Number.isFinite(age) && age >= 30 * dayMs ? 30 : 7;
}
