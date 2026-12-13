import { createSignal, For, onCleanup, onMount } from "solid-js";
import "./session-rolodex.css";

export type SessionStat = { label: string; value: string | number; detail: string };

/** Page-scroll driven: no wheel/touch interception or nested scrolling. */
export function SessionRolodex(props: { stats: SessionStat[] }) {
  let root!: HTMLElement;
  let stage!: HTMLDivElement;
  const [progress, setProgress] = createSignal(0);
  const [reduced, setReduced] = createSignal(true);
  const [showAll, setShowAll] = createSignal(false);
  const flat = () => reduced() || showAll();
  const index = () => Math.round(progress());
  const stride = () => Math.max(160, Math.min(240, window.innerHeight * 0.24));
  const top = 24;
  onMount(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce), (max-height: 600px)");
    const preference = () => setReduced(media.matches);
    preference();
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (flat()) return;
      root.style.setProperty("--session-stage-height", stage.offsetHeight + "px");
      const distance = top - root.getBoundingClientRect().top;
      setProgress(Math.max(0, Math.min(props.stats.length - 1, distance / stride())));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    media.addEventListener("change", preference);
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    observer.observe(stage);
    schedule();
    onCleanup(() => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      media.removeEventListener("change", preference);
    });
  });
  const go = (next: number) => {
    window.scrollBy({
      top: root.getBoundingClientRect().top - top + next * stride(),
      behavior: "smooth",
    });
  };
  const toggle = () => {
    // Keep the controls in place when collapsing the long scroll track.
    const offset = stage.getBoundingClientRect().top;
    setShowAll(!showAll());
    window.scrollBy({ top: stage.getBoundingClientRect().top - offset, behavior: "instant" });
  };
  return (
    <section
      ref={(el) => {
        root = el;
      }}
      class="session-rolodex"
      classList={{ "is-flat": flat() }}
      aria-label="Sessions, in perspective"
      data-testid="session-rolodex"
      style={{ "--session-steps": props.stats.length - 1 }}
    >
      <div
        ref={(el) => {
          stage = el;
        }}
        class="session-rolodex-stage"
      >
        <div class="impact-section-head">
          <h2>Sessions, in perspective</h2>
          <button class="pill" onClick={toggle} aria-pressed={showAll()} hidden={reduced()}>
            {showAll() ? "Scroll through" : "Show all"}
          </button>
        </div>
        <p class="impact-note">Selected window unless noted</p>
        <dl class="session-rolodex-deck">
          <For each={props.stats}>
            {(stat, i) => {
              const delta = () => Math.max(-2, Math.min(2, i() - progress()));
              return (
                <div
                  class="session-rolodex-card"
                  data-active={i() === index()}
                  aria-hidden={!flat() && i() !== index() ? true : undefined}
                  style={{
                    transform: flat()
                      ? "none"
                      : "translateY(" +
                        delta() * 62 +
                        "px) translateZ(" +
                        -Math.abs(delta()) * 70 +
                        "px) rotateX(" +
                        -delta() * 26 +
                        "deg)",
                    "z-index": String(10 - Math.round(Math.abs(delta()) * 4)),
                    visibility: !flat() && Math.abs(i() - progress()) > 1.8 ? "hidden" : "visible",
                    "--session-ink": flat() ? 1 : Math.max(0, 1 - Math.abs(delta()) * 1.8),
                  }}
                >
                  <dt>{stat.label}</dt>
                  <dd>{stat.value}</dd>
                  <p class="impact-note">{stat.detail}</p>
                </div>
              );
            }}
          </For>
        </dl>
        <div class="session-rolodex-controls" hidden={flat()}>
          <span class="impact-note">
            Scroll to turn · {index() + 1} / {props.stats.length}
          </span>
          <div>
            <button
              class="pill"
              aria-label="Previous session stat"
              disabled={index() === 0}
              onClick={() => go(index() - 1)}
            >
              ↑
            </button>
            <button
              class="pill"
              aria-label="Next session stat"
              disabled={index() === props.stats.length - 1}
              onClick={() => go(index() + 1)}
            >
              ↓
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
