import { AlertCircle, ArrowRight, Inbox } from "lucide-solid";
import { createRetainedQuery } from "@heyditto/console-core";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  on,
  Show,
} from "solid-js";
import { Pill } from "./primitives";

export function PageSkeleton(props: { rows?: number }) {
  return (
    <div class="skel" aria-label="Loading" aria-busy="true">
      <div class="skeleton skeleton-title" />
      <div class="skeleton skeleton-line" />
      <For each={Array.from({ length: props.rows ?? 3 }, (_, i) => i)}>
        {() => <div class="skeleton skeleton-row" />}
      </For>
    </div>
  );
}

export function LoadingRows(props: { rows?: number }) {
  return (
    <div class="stack-sm" aria-label="Loading" aria-busy="true">
      <For each={Array.from({ length: props.rows ?? 3 }, (_, i) => i)}>
        {() => <div class="skeleton skeleton-row" />}
      </For>
    </div>
  );
}

export function EmptyState(props: {
  title: string;
  description: string;
  action?: JSX.Element;
  icon?: JSX.Element;
  /** 3 inside a section that already has its h2. */
  level?: 2 | 3;
}) {
  return (
    <section class="empty">
      {props.icon ?? <Inbox aria-hidden="true" />}
      {props.level === 3 ? <h3>{props.title}</h3> : <h2>{props.title}</h2>}
      <p>{props.description}</p>
      {props.action}
    </section>
  );
}

/**
 * The message a person can act on for a failed load: never the browser's
 * raw text. No answer at all is "couldn't reach Ditto"; a server error says
 * Ditto had a problem; anything else is the backend's own words.
 */
export function loadProblem(error: unknown): string {
  const e = (error ?? {}) as { status?: unknown; message?: unknown; name?: unknown };
  const message = typeof e.message === "string" ? e.message : "";
  if (
    typeof e.status !== "number" &&
    (e.name === "TypeError" || /NetworkError|Failed to fetch|Load failed|network/i.test(message))
  )
    return "Couldn't reach Ditto. Check your connection and try again.";
  if (typeof e.status === "number" && e.status >= 500)
    return "Ditto had a problem loading this. Try again in a moment.";
  return message || "Something went wrong. Try again.";
}

export function ErrorState(props: {
  title?: string;
  message: string;
  onRetry?: () => void;
  /** The failed request's reference (the backend request id), to quote when reporting it. */
  reference?: string;
  /** 1 when the error replaces a whole page (it then carries the page's h1). */
  level?: 1 | 2;
  /** A way back (a breadcrumb), for a page that failed to load. */
  back?: JSX.Element;
}) {
  const [copied, setCopied] = createSignal(false);
  const details = () =>
    [
      props.title ?? "We couldn't load this",
      props.message,
      props.reference ? `Reference: ${props.reference}` : "",
      typeof window !== "undefined" ? `Page: ${window.location.href}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  return (
    <section class="errbox" role="alert">
      <AlertCircle aria-hidden="true" />
      <div class="body">
        {props.back}
        {props.level === 1 ? (
          <h1 tabindex="-1">{props.title ?? "We couldn't load this"}</h1>
        ) : (
          <h2>{props.title ?? "We couldn't load this"}</h2>
        )}
        <p>{props.message}</p>
        <Show when={props.reference}>
          <p class="tiny muted" data-testid="error-reference">
            Reference <span class="mono">{props.reference}</span>
          </p>
        </Show>
      </div>
      <div class="errbox-actions">
        {props.onRetry ? (
          <Pill tone="ghost" onClick={props.onRetry} data-testid="error-retry">
            Try again <ArrowRight aria-hidden="true" />
          </Pill>
        ) : null}
        <Pill
          tone="ghost"
          size="sm"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(details())
              .then(() => setCopied(true))
              .catch(() => undefined)
          }
          data-testid="error-copy"
        >
          {copied() ? "Copied: paste it in your feedback" : "Copy details for feedback"}
        </Pill>
      </div>
    </section>
  );
}

/**
 * Renders the three async states around a TanStack query without suspending.
 * The child owner is created once and reads current data through an accessor,
 * so successful responses update content without remounting local UI state.
 */
export function QueryView<T>(props: {
  query: {
    isPending: boolean;
    isSuccess: boolean;
    isError: boolean;
    error: unknown;
    data: T | undefined;
    refetch: () => unknown;
  };
  /** Account/resource identity boundary for retained data. */
  scope: Accessor<unknown>;
  loading?: JSX.Element;
  empty?: (data: T) => boolean;
  emptyView?: JSX.Element;
  errorTitle?: string;
  /** 1 when the failure replaces the whole page (it then carries the h1). */
  errorLevel?: 1 | 2;
  /** A way back shown with a whole-page failure. */
  errorBack?: JSX.Element;
  children: (data: Accessor<T>) => JSX.Element;
}) {
  const retained = createRetainedQuery({ query: props.query, scope: props.scope });
  const data = () => retained.data() as T;
  const scopeOwner = createMemo(() => ({ value: props.scope() }), undefined, {
    equals: (previous, next) => Object.is(previous?.value, next.value),
  });
  const reference = () => {
    const ref = (retained.error() as { ref?: unknown } | undefined)?.ref;
    return typeof ref === "string" && ref ? ref : undefined;
  };
  let container: HTMLDivElement | undefined;
  let retried = false;
  const retry = () => {
    retried = true;
    void retained.refetch();
  };
  // After a retry succeeds, focus the region's heading: the Try again button
  // is gone, and focus must not drop to the page.
  createEffect(
    on(
      () => retained.isReady(),
      (ready) => {
        if (!ready || !retried) return;
        retried = false;
        requestAnimationFrame(() => {
          const heading = container?.querySelector<HTMLElement>("h1, h2, h3");
          if (!heading) return;
          if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
          heading.focus({ preventScroll: true });
        });
      },
      { defer: true },
    ),
  );
  const unavailable = () =>
    !retained.isReady() && retained.isPending() ? (
      (props.loading ?? <LoadingRows />)
    ) : !retained.isReady() && retained.error() !== undefined ? (
      <ErrorState
        title={props.errorTitle}
        message={loadProblem(retained.error())}
        reference={reference()}
        level={props.errorLevel}
        back={props.errorBack}
        onRetry={retry}
      />
    ) : null;

  return (
    <div class="query-view" ref={(el) => (container = el)}>
      <Show when={scopeOwner()} keyed>
        {(_scope) => (
          <Show when={retained.isReady()} fallback={unavailable()}>
            {(_ready) => (
              <Show when={!props.empty?.(data())} fallback={props.emptyView}>
                {(_nonEmpty) => props.children(data)}
              </Show>
            )}
          </Show>
        )}
      </Show>
    </div>
  );
}
