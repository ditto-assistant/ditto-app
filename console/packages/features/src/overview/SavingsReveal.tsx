import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  type JSX,
} from "solid-js";
import type { DeveloperOverview } from "@heyditto/api-client";
import { strategyLabel } from "../endpoints/EndpointSavings";

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

/** Zoom into the percentage's detail without leaving the overview canvas. */
export function SavingsReveal(props: {
  data: DeveloperOverview;
  amount: number;
  controls: JSX.Element;
  showSavings: boolean;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const id = createUniqueId();
  let trigger!: HTMLButtonElement;
  let detail: HTMLDivElement | undefined;
  let back!: HTMLButtonElement;
  let motion: Animation | undefined;
  let generation = 0;
  const savings = createMemo(() =>
    Math.max(
      0,
      props.data.saved -
        (props.data.strategies.find((s) => s.strategy === "provider_discount")?.saved ?? 0),
    ),
  );
  const share = () => savings() / Math.max(0.01, props.data.spend + savings());
  const slices = () => {
    const parts = [
      { label: "Spend", value: Math.max(0, props.data.spend), color: "var(--line)" },
      { label: "Savings", value: savings(), color: "var(--accent)" },
    ];
    return parts.map((p, i) => ({
      ...p,
      offset: i ? 100 * (1 - share()) : 0,
      size: i ? 100 * share() : 100 * (1 - share()),
    }));
  };
  const animate = (opening: boolean) => {
    if (!detail) return;
    motion?.cancel();
    const token = ++generation;
    const source = trigger.getBoundingClientRect(),
      target = detail.getBoundingClientRect();
    detail.style.transformOrigin =
      source.x +
      source.width / 2 -
      target.x +
      "px " +
      (source.y + source.height / 2 - target.y) +
      "px";
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (opening) back.focus({ preventScroll: true });
    const closeFrame = { transform: "scale(0.12)", opacity: 0 };
    const openFrame = { transform: "scale(1)", opacity: 1 };
    motion = detail.animate(opening ? [closeFrame, openFrame] : [openFrame, closeFrame], {
      duration: reduced ? 0 : opening ? 420 : 280,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      fill: "both",
    });
    void motion.finished
      .then(() => {
        if (token !== generation) return;
        motion?.cancel();
        if (!opening) {
          setOpen(false);
          trigger.focus({ preventScroll: true });
        } else {
          back.focus({ preventScroll: true });
        }
      })
      .catch(() => undefined);
  };
  createEffect(() => {
    if (open()) animate(true);
  });
  createEffect(() => {
    if (!props.showSavings) {
      generation++;
      motion?.cancel();
      setOpen(false);
    }
  });
  onCleanup(() => {
    generation++;
    motion?.cancel();
  });
  return (
    <div
      class="impact-spend-content"
      classList={{ "is-showing-savings": open() }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open()) {
          e.preventDefault();
          animate(false);
        }
      }}
    >
      <div class="impact-spend-layer" inert={open()} aria-hidden={open()}>
        <div class="impact-section-head">
          <div class="impact-spend-heading">
            <h2>Your spend</h2>
            <div class="impact-amount-row" data-long-amount={money(props.amount).length > 9}>
              <div class="impact-amount">{money(props.amount)}</div>
              <Show when={props.showSavings}>
                <button
                  ref={(el) => {
                    trigger = el;
                  }}
                  class="impact-savings-trigger"
                  aria-expanded={open()}
                  aria-controls={id}
                  aria-describedby={id + "-hint"}
                  aria-label={
                    Math.round(share() * 100) +
                    "% saved. " +
                    (open() ? "Close" : "Explore") +
                    " savings breakdown"
                  }
                  onClick={() => (open() ? animate(false) : setOpen(true))}
                >
                  <span>{Math.round(share() * 100)}% saved</span>
                  <span aria-hidden="true">{open() ? "↙" : "↗"}</span>
                  <span class="impact-savings-hint" id={id + "-hint"} role="tooltip">
                    {open() ? "Back to spend" : "Explore savings"}
                  </span>
                </button>
              </Show>
            </div>
          </div>
          {props.controls}
        </div>
        {props.children}
      </div>
      <Show when={open() && props.showSavings}>
        <div
          ref={(el) => {
            detail = el;
          }}
          id={id}
          role="region"
          aria-label="Savings breakdown"
          class="impact-savings-detail"
        >
          <div class="impact-savings-toolbar">
            <h2>Your savings</h2>
            <button
              ref={(el) => {
                back = el;
              }}
              class="pill"
              onClick={() => animate(false)}
            >
              Back to spend ↙
            </button>
          </div>
          <div class="impact-savings-body">
            <div class="impact-saving-visual">
              <svg viewBox="0 0 160 160" role="img" aria-label="Estimated spend and savings share">
                <For each={slices()}>
                  {(s) => (
                    <circle
                      cx="80"
                      cy="80"
                      r="60"
                      fill="none"
                      stroke={s.color}
                      stroke-width="20"
                      pathLength="100"
                      stroke-dasharray={s.size + " " + (100 - s.size)}
                      stroke-dashoffset={-s.offset}
                      transform="rotate(-90 80 80)"
                    />
                  )}
                </For>
                <text x="80" y="86" text-anchor="middle" fill="currentColor">
                  {Math.round(share() * 100)}%
                </text>
              </svg>
              <div>
                <strong>{money(savings())} saved</strong>
                <br />
                <span>of {money(props.data.spend + savings())} estimated baseline</span>
              </div>
            </div>
            <For each={props.data.strategies}>
              {(s) => (
                <div class="impact-strategy">
                  <span>{strategyLabel(s.strategy)}</span>
                  <strong>{money(s.saved)}</strong>
                </div>
              )}
            </For>
            <Show when={!props.data.strategies.length}>
              <p class="impact-note">No savings recorded in this period yet.</p>
            </Show>
            <p class="impact-note">
              Compared with recorded baselines. Provider discounts are separate from Ditto
              optimizations.
            </p>
          </div>
        </div>
      </Show>
    </div>
  );
}
