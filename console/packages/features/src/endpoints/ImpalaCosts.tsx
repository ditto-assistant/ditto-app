import { Show } from "solid-js";
import type { ImpalaCostReport } from "@heyditto/api-client";
import { formatNumber, formatUsd } from "@heyditto/console-core";
import { KeyedFor } from "@heyditto/console-ui";

/** The server only includes this report for the private pilot user. */
function LegacyImpalaCosts(props: { report: ImpalaCostReport; label: string }) {
  const usd = (value: number) => formatUsd(value, { precise: true });
  return (
    <section class="stack" style={{ gap: "10px" }} data-testid="impala-costs">
      <strong>Cost comparison · {props.label} (private pilot)</strong>
      <p class="muted small" style={{ margin: 0 }}>
        Provider-reported expense:{" "}
        <strong>
          {props.report.reportedCostUsd === null
            ? "Not reported"
            : usd(props.report.reportedCostUsd)}
        </strong>{" "}
        ({formatNumber(props.report.reportedCostCalls)} of {formatNumber(props.report.calls)}{" "}
        successful Review calls).
      </p>
      <p class="muted small" style={{ margin: 0 }}>
        <Show when={props.report.tierSelectionAvailable === false}>
          Tier selection is not available for this pilot.{" "}
        </Show>
        {props.report.reportedSavingsUsd === null
          ? "Actual savings are unknown without complete receipts and token usage. The figures below are quote scenarios, not invoices or changes to your Ditto bill."
          : "The comparison below uses the provider's billed-cost receipts and the current OpenRouter rate card."}
      </p>
      <p class="muted small" style={{ margin: 0 }}>
        Complete token usage covers {formatNumber(props.report.usageCalls)} of{" "}
        {formatNumber(props.report.calls)} successful calls. OpenRouter comparison at its current
        stored GLM Flash rate card:{" "}
        {props.report.openRouterUsd === null ? "unavailable" : usd(props.report.openRouterUsd)} for
        the same input, cached input and output tokens.
      </p>
      <Show when={props.report.reportedSavingsUsd !== null}>
        <p class="small" style={{ margin: 0 }} data-testid="impala-reported-saving">
          Saving based on reported expense vs OpenRouter:{" "}
          <strong>{usd(props.report.reportedSavingsUsd!)}</strong>. All successful calls have
          receipts and complete token usage.
        </p>
      </Show>
      <Show when={props.report.reportedSavingsUsd === null && props.report.scenarios.length > 0}>
        <div class="table-wrap">
          <table class="table" aria-label="Impala quoted cost scenarios">
            <thead>
              <tr>
                <th>Quoted tier</th>
                <th>Estimated expense</th>
                <th>Estimated saving vs OpenRouter</th>
              </tr>
            </thead>
            <tbody>
              <KeyedFor each={props.report.scenarios} by={(scenario) => scenario.tier}>
                {(scenario) => (
                  <tr>
                    <td>{scenario().tier}</td>
                    <td>{usd(scenario().estimatedCostUsd)}</td>
                    <td>
                      {scenario().estimatedSavingsUsd === null
                        ? "Unavailable"
                        : usd(scenario().estimatedSavingsUsd!)}
                    </td>
                  </tr>
                )}
              </KeyedFor>
            </tbody>
          </table>
        </div>
      </Show>
      <p class="muted tiny" style={{ margin: 0 }}>
        Source: {props.report.quoteSource}, prices as of {props.report.quoteDate}. Missing receipts
        remain unknown.
      </p>
    </section>
  );
}

function billingBoundary(estimate: NonNullable<ImpalaCostReport["standardEstimate"]>) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: estimate.billingTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(estimate.billingStartsAt));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")} at ${part("hour")}:${part("minute")} ${estimate.billingTimezone}`;
}

/** New fields are optional so this console can safely run against the older API. */
const rate = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 10,
});

export function ImpalaCosts(props: { report: ImpalaCostReport; label: string }) {
  const usd = (n: number) => formatUsd(n, { precise: true });
  return (
    <Show when={props.report.standardEstimate} fallback={<LegacyImpalaCosts {...props} />}>
      {(estimate) => (
        <section class="stack" style={{ gap: "10px" }} data-testid="impala-costs">
          <strong>Impala Standard costs · {props.label} (private pilot)</strong>
          <p class="small" style={{ margin: 0 }} data-testid="impala-estimated-cost">
            Estimated supplier expense:{" "}
            <strong>
              {estimate().estimatedCostUsd === null
                ? "Unavailable"
                : usd(estimate().estimatedCostUsd!)}
            </strong>
            . This estimate uses Pat's confirmed Standard rates. It is not a provider receipt or
            your Ditto bill.
          </p>
          <p class="muted small" style={{ margin: 0 }}>
            Rates per 1M tokens: {rate.format(estimate().inputPerMillion)} uncached input,{" "}
            {rate.format(estimate().cachedInputPerMillion)} cached input,{" "}
            {rate.format(estimate().outputPerMillion)} output including reasoning. No additional
            fees.
          </p>
          <p class="small" style={{ margin: 0 }} data-testid="impala-free-usage">
            Free usage: {formatNumber(estimate().waivedCalls)} calls before{" "}
            {billingBoundary(estimate())} have $0 supplier expense under the waiver. Later calls:{" "}
            {formatNumber(estimate().billableCalls)}. Complete token usage covers{" "}
            {formatNumber(estimate().billableUsageCalls)} of those calls.
          </p>
          <p class="muted tiny" style={{ margin: 0 }}>
            The reporting boundary uses {estimate().billingTimezone}. Pat confirmed the billing day;
            the exact provider cutoff remains unconfirmed.
          </p>
          <p class="small" style={{ margin: 0 }}>
            Provider-reported expense:{" "}
            <strong>
              {props.report.reportedCostUsd === null
                ? "Not reported"
                : usd(props.report.reportedCostUsd)}
            </strong>{" "}
            ({formatNumber(props.report.reportedCostCalls)} of {formatNumber(props.report.calls)}{" "}
            successful calls). Missing receipts remain unknown. Free usage is kept separate from
            receipts.
          </p>
          <p class="muted small" style={{ margin: 0 }}>
            OpenRouter comparison at its current stored GLM Flash card:{" "}
            {props.report.openRouterUsd === null ? "unavailable" : usd(props.report.openRouterUsd)}.
            Complete token usage covers {formatNumber(props.report.usageCalls)} of{" "}
            {formatNumber(props.report.calls)} calls.
          </p>
          <p class="small" style={{ margin: 0 }} data-testid="impala-estimated-saving">
            Estimated saving vs OpenRouter:{" "}
            <strong>
              {estimate().estimatedSavingsUsd === null
                ? "Unavailable"
                : usd(estimate().estimatedSavingsUsd!)}
            </strong>
            . This comparison includes waived calls. Invoice savings remain unverified until billing
            records reconcile.
          </p>
          <Show when={props.report.reportedSavingsUsd !== null}>
            <p class="small" style={{ margin: 0 }} data-testid="impala-reported-saving">
              Saving based on reported expense vs OpenRouter:{" "}
              <strong>{usd(props.report.reportedSavingsUsd!)}</strong>. All successful calls have
              receipts and complete token usage.
            </p>
          </Show>
          <p class="muted tiny" style={{ margin: 0 }}>
            <a href={estimate().sourceUrl} target="_blank" rel="noreferrer">
              Pat's rate confirmation
            </a>
            , {props.report.quoteDate}.{" "}
            <Show when={props.report.tierSelectionAvailable === false}>
              Tier selection is not available for this pilot.
            </Show>
          </p>
        </section>
      )}
    </Show>
  );
}
