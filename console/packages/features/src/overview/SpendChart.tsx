import { AxisType } from "@unovis/ts/components/axis/types";
import { CrosshairSnapMode } from "@unovis/ts/components/crosshair/constants";
import { CurveType } from "@unovis/ts/types/curve";
import { Position } from "@unovis/ts/types/position";
import { VisArea } from "@unovis/solid/components/area";
import { VisAxis } from "@unovis/solid/components/axis";
import { VisCrosshair } from "@unovis/solid/components/crosshair";
import { VisLine } from "@unovis/solid/components/line";
import { VisScatter } from "@unovis/solid/components/scatter";
import { VisTooltip } from "@unovis/solid/components/tooltip";
import { VisXYContainer } from "@unovis/solid/containers/xy-container";
import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js";

export type SpendPoint = {
  at: number;
  spend: number;
  saved: number;
  requests: number;
};

const money = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n >= 100 ? 0 : 2,
  }).format(n);

const fullMoney = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

const dateLabel = (at: number, hourly: boolean) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: hourly ? "numeric" : undefined,
    timeZone: "UTC",
  }).format(new Date(at));

const detailDate = (at: number, hourly: boolean) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: hourly ? "numeric" : undefined,
    minute: hourly ? "2-digit" : undefined,
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(new Date(at));

const tooltip = (point: SpendPoint, hourly: boolean) =>
  `<div class="impact-chart-tooltip"><strong>${detailDate(point.at, hourly)}</strong><span>${fullMoney(point.spend)} spent</span><span>${point.requests.toLocaleString("en-US")} requests</span></div>`;

export function SpendChart(props: {
  points: SpendPoint[];
  generatedAt: string;
  resetKey: string;
  windowDays: number;
  zoomed: boolean;
  onToggleZoom: () => void;
}) {
  const [forcedIndex, setForcedIndex] = createSignal<number | null>(null),
    [hoverIndex, setHoverIndex] = createSignal<number | null>(null),
    [reducedMotion, setReducedMotion] = createSignal(false);
  let lastResetKey = props.resetKey;
  let chartEl: HTMLDivElement | undefined;
  let touchUntil = 0;
  onMount(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    const clearForced = () => {
      if (Date.now() > touchUntil) setForcedIndex(null);
    };
    update();
    media.addEventListener("change", update);
    chartEl?.addEventListener("mousemove", clearForced, { capture: true });
    onCleanup(() => {
      media.removeEventListener("change", update);
      chartEl?.removeEventListener("mousemove", clearForced, { capture: true });
    });
  });
  createEffect(() => {
    if (props.resetKey !== lastResetKey) {
      lastResetKey = props.resetKey;
      setForcedIndex(null);
      setHoverIndex(null);
      return;
    }
    const clampIndex = (index: number | null) => {
      if (index === null || props.points.length === 0) return null;
      return Math.min(Math.max(0, props.points.length - 1), Math.max(0, index));
    };
    setForcedIndex(clampIndex);
    setHoverIndex(clampIndex);
  });
  const hourly = () => props.windowDays === 1;
  const fallbackIndex = () => Math.max(0, props.points.length - 1);
  const activeIndex = () => forcedIndex() ?? hoverIndex() ?? fallbackIndex();
  const activePoint = () => props.points[activeIndex()] ?? null;
  const forcedPoint = () => {
    const index = forcedIndex();
    return index === null ? null : (props.points[index] ?? null);
  };
  const x = (d: SpendPoint) => d.at;
  const y = (d: SpendPoint) => d.spend;
  const maxSpend = createMemo(() => Math.max(0, ...props.points.map((p) => p.spend)));
  const xDomain = createMemo<[number | undefined, number | undefined]>(() => [
    props.points[0]?.at,
    props.points.at(-1)?.at,
  ]);
  const yDomain = createMemo<[number | undefined, number | undefined]>(() => [
    0,
    maxSpend() > 0 ? maxSpend() : 1,
  ]);
  const statusText = () => {
    const point = activePoint();
    if (!point) return "No spend period selected.";
    return `${detailDate(point.at, hourly())}: ${fullMoney(point.spend)} spent, ${point.requests.toLocaleString("en-US")} requests.`;
  };
  const clampToPoint = (index: number) =>
    props.points.length === 0
      ? null
      : Math.min(Math.max(0, props.points.length - 1), Math.max(0, index));
  const forceInspection = (index: number) => setForcedIndex(clampToPoint(index));
  const setHoverInspection = (point: SpendPoint | undefined, index: number | undefined) => {
    if (typeof index === "number") {
      setHoverIndex(clampToPoint(index));
      return;
    }
    const pointIndex = point ? props.points.indexOf(point) : -1;
    setHoverIndex(pointIndex >= 0 ? pointIndex : null);
  };
  return (
    <div class="impact-chart-block">
      <button
        class="impact-chart-zoom"
        aria-label={props.zoomed ? "Collapse spend chart" : "Expand spend chart"}
        onClick={props.onToggleZoom}
      >
        {props.zoomed ? "Collapse" : "Expand"}
      </button>
      <div
        ref={(el) => {
          chartEl = el;
        }}
        class="impact-chart"
        role="group"
        aria-label="Recorded spend over time. Use arrow keys to inspect each UTC bucket, or tap the chart."
        tabIndex="0"
        data-point-count={props.points.length}
        onPointerUp={(event) => {
          if (event.pointerType !== "touch" || !chartEl || !props.points.length) return;
          touchUntil = Date.now() + 800;
          const paths = [...chartEl.querySelectorAll("svg path")]
            .map((node) => node.getBoundingClientRect())
            .filter((rect) => rect.width > 20);
          const plot = paths.sort((a, b) => b.width - a.width)[0];
          if (plot)
            forceInspection(
              Math.round(
                Math.max(0, Math.min(1, (event.clientX - plot.left) / plot.width)) *
                  (props.points.length - 1),
              ),
            );
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onToggleZoom();
          }
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const delta = event.key === "ArrowLeft" ? -1 : 1;
          forceInspection(activeIndex() + delta);
        }}
      >
        <VisXYContainer
          data={props.points}
          height={props.zoomed ? 340 : 210}
          duration={reducedMotion() ? 0 : 220}
          autoMargin
          preventEmptyDomain
          xDomain={xDomain()}
          yDomain={yDomain()}
          class="impact-unovis"
        >
          <VisArea<SpendPoint>
            x={x}
            y={y}
            baseline={() => 0}
            curveType={CurveType.Linear}
            color={() => "var(--accent)"}
            opacity={() => 0.1}
            duration={reducedMotion() ? 0 : 220}
          />
          <VisLine<SpendPoint>
            x={x}
            y={y}
            curveType={CurveType.Linear}
            color={() => "var(--accent)"}
            lineWidth={2}
            interpolateMissingData={false}
            duration={reducedMotion() ? 0 : 220}
          />
          <VisScatter<SpendPoint>
            x={x}
            y={y}
            color={() => "var(--accent)"}
            strokeColor={() => "var(--canvas)"}
            strokeWidth={1.5}
            size={(d) => (d.spend > 0 || props.points.length === 1 ? 5 : 0)}
            duration={reducedMotion() ? 0 : 220}
          />
          <VisAxis<SpendPoint>
            type={AxisType.X}
            position={Position.Bottom}
            gridLine={false}
            tickLine={false}
            domainLine={false}
            tickTextColor="var(--fg-muted)"
            tickTextFontSize="11px"
            tickSpacing={props.zoomed ? 110 : 150}
            tickFormat={(tick) => dateLabel(Number(tick), hourly())}
          />
          <VisAxis<SpendPoint>
            type={AxisType.Y}
            position={Position.Left}
            gridLine
            tickLine={false}
            domainLine={false}
            tickTextColor="var(--fg-muted)"
            tickTextFontSize="11px"
            numTicks={3}
            tickFormat={(tick) => money(Number(tick))}
          />
          <VisCrosshair<SpendPoint>
            x={x}
            y={y}
            color={() => "var(--accent)"}
            circleRadius={4}
            snapMode={CrosshairSnapMode.X}
            hideWhenFarFromPointer={false}
            visibilityThreshold={0}
            template={(point) => tooltip(point, hourly())}
            forceShowAt={forcedPoint()?.at}
            onCrosshairMove={(_xValue, point, index, sourceEvent) => {
              if (sourceEvent?.type === "mousemove" && Date.now() > touchUntil)
                setForcedIndex(null);
              setHoverInspection(point, index);
            }}
          />
          <VisTooltip />
        </VisXYContainer>
      </div>
      <Show when={activePoint()}>
        <span class="sr-only" role="status" aria-live="polite">
          {statusText()}
        </span>
      </Show>
    </div>
  );
}
