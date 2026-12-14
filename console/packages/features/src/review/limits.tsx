import { Show } from "solid-js";
import type { ReviewRepository } from "@heyditto/api-client";
import { creditsToUsd, formatUsd, isUnlimitedCredits } from "@heyditto/console-core";
import { reviewUsd } from "./model";
import { reviewNow } from "./ui";

/** What the console knows about the endpoint a repository reviews on. */
export interface LimitEndpoint {
  id: string;
  name: string;
  spendLimitTokens?: number | null;
  spentTokens?: number | null;
  spendPeriod?: string | null;
}

export interface LimitState {
  /** A review started now would not run: skipped by admission, or refused by the Router. */
  reached: boolean;
  /** 80% or more of it. */
  near: boolean;
  /**
   * Repository budget only: room for one review now, but reviews already in
   * flight reserve their bounds too (#3075 admission counts them), so the
   * next one may be skipped.
   */
  maybe?: boolean;
  /** Which limit: the endpoint's, or the repository's own monthly budget. */
  scope: "endpoint" | "repository";
  limitUsd: number;
  spentUsd: number;
  endpointId: string;
  endpointName: string;
  resetsAt: string | null;
  period: string | null;
  /** One review's budget, when known: the room a review needs. */
  boundUsd?: number;
  /**
   * The backend checks before calling a model (#3075 admission: a skip);
   * without it (backend main), the Router refuses the review's calls mid-run.
   */
  admission: boolean;
}

/**
 * The repository's spend against its hard limits: the backend's `spend`
 * block when it sends one (backend "Spend controls", #3075), else the review
 * endpoint's own balance (what the endpoints page reads, backend main). Null
 * when there is no limit, or nothing to read.
 *
 * With the spend block, the rules are #3075's admission (spend.go): every cap
 * needs one review's bound of room; the endpoint's figure already includes
 * reservations; the repository's `monthSpentUsd` is booked spend only, and
 * the backend also counts what reviews in flight reserve, which the block
 * does not break out. So when `limitReached` says the next review would be
 * skipped and neither booked figure explains it, reservations against the
 * repository budget do. A used-up cap is named before one that lacks room.
 */
export function limitState(
  repo: (Pick<ReviewRepository, "spend" | "endpointId"> & { budgetCents?: number }) | undefined,
  endpoint: LimitEndpoint | undefined,
): LimitState | null {
  const bound = typeof repo?.budgetCents === "number" ? repo.budgetCents / 100 : 0;
  const spend = repo?.spend;
  const base = {
    endpointId: endpoint?.id ?? repo?.endpointId ?? "",
    endpointName: endpoint?.name ?? "the review endpoint",
    resetsAt: spend?.periodResetsAt ?? null,
    period: endpoint?.spendPeriod ?? null,
    boundUsd: bound || undefined,
  };
  if (!spend) {
    // Backend main: no admission. The Router refuses calls past the
    // endpoint's limit, so a review fails without posting.
    if (!endpoint || isUnlimitedCredits(endpoint.spendLimitTokens)) return null;
    const limit = creditsToUsd(endpoint.spendLimitTokens!);
    const spent = creditsToUsd(endpoint.spentTokens ?? 0);
    return {
      ...base,
      admission: false,
      scope: "endpoint",
      limitUsd: limit,
      spentUsd: spent,
      reached: spent >= limit,
      near: spent >= limit * 0.8,
    };
  }
  const states: (LimitState & { usedUp: boolean })[] = [];
  const hasEndpointLimit = typeof spend.endpointLimitUsd === "number" && spend.endpointLimitUsd > 0;
  let endpointBlocks = false;
  if (hasEndpointLimit) {
    const limit = spend.endpointLimitUsd!;
    const spent = spend.endpointSpentUsd ?? 0;
    endpointBlocks = limit < bound || spent >= limit || limit - spent < bound;
    states.push({
      ...base,
      admission: true,
      scope: "endpoint",
      limitUsd: limit,
      spentUsd: spent,
      reached: endpointBlocks,
      near: spent >= limit * 0.8,
      usedUp: spent >= limit,
    });
  }
  const budget = spend.monthlyBudgetUsd;
  if (typeof budget === "number" && budget > 0) {
    const booked = spend.monthSpentUsd ?? 0;
    const noRoom = booked + bound > budget + 1e-9;
    // Only reservations of reviews in flight can explain a skip neither
    // booked figure does.
    const reserved = Boolean(spend.limitReached) && !noRoom && !endpointBlocks;
    states.push({
      ...base,
      admission: true,
      scope: "repository",
      limitUsd: budget,
      spentUsd: booked,
      reached: noRoom || reserved,
      near: booked + bound >= budget * 0.8,
      maybe: !noRoom && !reserved && booked + 2 * bound > budget + 1e-9,
      usedUp: booked >= budget,
    });
  }
  const pick =
    states.find((s) => s.reached && s.usedUp) ??
    states.find((s) => s.reached) ??
    states.find((s) => s.maybe) ??
    states.find((s) => s.near) ??
    states[0];
  if (!pick) return null;
  const { usedUp: _usedUp, ...state } = pick;
  return state;
}

const money = (usd: number) => reviewUsd(usd);

/** A money action on an over-limit endpoint: say it will be refused, and where to raise the limit. */
export function OverLimitNotice(props: {
  state: LimitState | null;
  /** What the person is about to do, e.g. "This review". */
  subject?: string;
  testid?: string;
  /** An owner or admin: offered the link that raises the limit; others are told who can. */
  canManage?: boolean;
  /** Where the repository's monthly budget is set (its settings page). */
  budgetHref?: string;
}) {
  return (
    <Show when={props.state?.reached || props.state?.maybe ? props.state : undefined}>
      {(state) => (
        <p
          class="rv-warn tiny"
          role={state().reached ? "alert" : "status"}
          data-testid={props.testid ?? "over-limit"}
          data-limit-scope={state().scope}
        >
          <strong>
            {state().scope === "repository"
              ? state().reached
                ? "This repository's monthly review budget has no room for another review"
                : "This repository's monthly review budget is nearly used"
              : state().spentUsd < state().limitUsd
                ? `${state().endpointName} has too little room for another review`
                : `${state().endpointName} is over its spend limit`}
          </strong>{" "}
          {state().scope === "repository"
            ? `(${money(state().spentUsd)} of ${money(state().limitUsd)} spent${state().boundUsd ? `; one review may cost up to ${money(state().boundUsd!)}` : ""}${state().reached && state().spentUsd + (state().boundUsd ?? 0) <= state().limitUsd ? "; reviews in progress hold the rest" : ""}). ${props.subject ?? "A review"} ${state().reached ? "will be skipped" : "may be skipped if other reviews are in flight"} before any model is called.`
            : state().admission
              ? `(${money(state().spentUsd)} of ${money(state().limitUsd)}, reserved spend included${state().boundUsd ? `; one review needs ${money(state().boundUsd!)} of room` : ""}). ${props.subject ?? "A review"} will be skipped before any model is called.`
              : `(${money(state().spentUsd)} of ${money(state().limitUsd)}${state().period && state().period !== "never" ? `, resets ${state().period}` : ""}). ${props.subject ?? "A review"} will be refused: the Router stops every call past the limit, so the review fails without posting.`}{" "}
          <Show
            when={props.canManage !== false}
            fallback={
              <span data-testid="over-limit-ask">
                An owner or admin of this workspace can raise it.
              </span>
            }
          >
            <a
              class="text-link"
              href={
                state().scope === "repository"
                  ? (props.budgetHref ?? "#review-monthly-budget")
                  : `/endpoints/${encodeURIComponent(state().endpointId)}?tab=access&section=budget#endpoint-settings-budget`
              }
            >
              {state().scope === "repository" ? "Raise the monthly budget" : "Raise the limit"}
            </a>
          </Show>
        </p>
      )}
    </Show>
  );
}

/** "Jan 1 – Jan 15, UTC": the calendar month so far, as budgets count it. */
function monthToDate(): string {
  const now = new Date(reviewNow());
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${day(start)} – ${day(now.getTime())}, UTC`;
}

/**
 * "Spent $X of limit $Y" for the review endpoint (and the repository's own
 * monthly budget, where the backend has one), or "no limit set": one line a
 * manager can read without opening the endpoint.
 */
export function SpendAgainstLimit(props: {
  repo: (Pick<ReviewRepository, "spend" | "monthlyBudgetUsd"> & object) | undefined;
  endpoint: LimitEndpoint | undefined;
}) {
  const endpointLine = () => {
    const ep = props.endpoint;
    const spend = props.repo?.spend;
    const spentUsd =
      typeof spend?.endpointSpentUsd === "number"
        ? spend.endpointSpentUsd
        : ep
          ? creditsToUsd(ep.spentTokens ?? 0)
          : null;
    const limitUsd =
      spend && "endpointLimitUsd" in spend
        ? (spend.endpointLimitUsd ?? null)
        : ep && !isUnlimitedCredits(ep.spendLimitTokens)
          ? creditsToUsd(ep.spendLimitTokens!)
          : null;
    if (spentUsd === null) return "";
    const noun: Record<string, string> = {
      monthly: "month",
      weekly: "week",
      daily: "day",
      yearly: "year",
    };
    // Dated, so a month-to-date figure never reads against "last 7 days".
    const period =
      ep?.spendPeriod && ep.spendPeriod !== "never"
        ? ep.spendPeriod === "monthly"
          ? ` this calendar month (${monthToDate()})`
          : ` this ${noun[ep.spendPeriod] ?? ep.spendPeriod}`
        : "";
    // Endpoint spend is everything billed to the endpoint in its limit's
    // period (reviews and any other traffic on it); the repository line is
    // this repository's reviews only, by UTC month. Named apart so two
    // different figures never read as one.
    const scope = "all traffic on the endpoint, not only reviews";
    return limitUsd === null || limitUsd <= 0
      ? `Endpoint${ep?.name ? ` ${ep.name}` : ""}: ${reviewUsd(spentUsd)} billed${period} (${scope}), no limit set.`
      : `Endpoint${ep?.name ? ` ${ep.name}` : ""}: ${reviewUsd(spentUsd)} of its ${formatUsd(limitUsd)} limit billed${period} (${scope}).`;
  };
  const repoLine = () => {
    const repo = props.repo;
    if (!repo || !("monthlyBudgetUsd" in repo)) return "";
    const spent = repo.spend?.monthSpentUsd;
    const spentText = typeof spent === "number" ? reviewUsd(spent) : null;
    if (repo.monthlyBudgetUsd == null)
      return spentText
        ? `This repository's reviews: ${spentText} this calendar month (${monthToDate()}), no monthly budget set.`
        : "This repository's reviews: no monthly budget set.";
    return spentText
      ? `This repository's reviews: ${spentText} of its ${formatUsd(repo.monthlyBudgetUsd)} monthly budget this calendar month (${monthToDate()}; reviews in flight reserve more).`
      : `This repository's reviews: ${formatUsd(repo.monthlyBudgetUsd)} monthly budget.`;
  };
  return (
    <Show when={endpointLine() || repoLine()}>
      <p class="tiny" data-testid="spend-against-limit">
        {endpointLine()}
        {endpointLine() && repoLine() ? " " : ""}
        {repoLine()}
      </p>
    </Show>
  );
}
