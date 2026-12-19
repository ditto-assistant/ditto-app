import { createMutation, useQueryClient } from "@tanstack/solid-query";
import { Check, CircleDashed, ExternalLink } from "lucide-solid";
import { For, Show } from "solid-js";
import { createQuery, createRetainedQuery, getDittoAppURL, useAuth } from "@heyditto/console-core";
import { type OnboardingJourney, onboardingAPI, queryKeys } from "@heyditto/api-client";
import { ErrorState, LoadingRows, PageHeader, Pill } from "@heyditto/console-ui";

function idempotencyStorageKey(userID: string, templateID: string) {
  return `ditto:console:onboarding:${userID}:${templateID}:install-key`;
}

const unavailableStorage = new Map<string, string>();

function idempotencyStore() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Test and privacy-restricted contexts do not expose Storage. They cannot
    // survive reloads, but still retain one in-memory key for an in-flight retry.
  }
  return unavailableStorage;
}

function installKey(userID: string, templateID: string) {
  const storageKey = idempotencyStorageKey(userID, templateID);
  const store = idempotencyStore();
  const fallback = unavailableStorage.get(storageKey);
  if (fallback) return fallback;
  if (!(store instanceof Map)) {
    try {
      const existing = store.getItem(storageKey);
      if (existing) return existing;
    } catch {
      // Use the per-session key below when storage access is restricted.
    }
  }
  const generated = globalThis.crypto?.randomUUID?.();
  if (!generated)
    throw new Error(
      "Your browser cannot create a safe installation key. Please update it and try again.",
    );
  try {
    if (store instanceof Map) store.set(storageKey, generated);
    else store.setItem(storageKey, generated);
  } catch {
    unavailableStorage.set(storageKey, generated);
  }
  return generated;
}

function journeyStatus(journey: OnboardingJourney) {
  const connected = journey.requirements.filter((item) => item.status === "connected").length;
  if (journey.dismissed) return "Setup is paused. Resume when you are ready.";
  if (journey.stage === "ready")
    return `${connected} of ${journey.requirements.length} required apps validated. Your agent is ready to try.`;
  if (journey.stage === "completed")
    return "Your first requested result was recorded. You can return to this setup at any time.";
  return `${connected} of ${journey.requirements.length} required apps connected. Your draft agent needs setup.`;
}

/** Shared personal-template view. The backend remains the sole progress authority. */
export function OnboardingTemplatesPage() {
  const client = useQueryClient();
  const auth = useAuth();
  const userID = () => auth.user()?.userID ?? "";
  const templateQuery = createQuery(() => ({
    queryKey: queryKeys.templates(userID()),
    queryFn: onboardingAPI.templates,
  }));
  const journeyQuery = createQuery(() => ({
    queryKey: queryKeys.onboardingJourneys(userID()),
    queryFn: onboardingAPI.journeys,
  }));
  const templates = createRetainedQuery({ query: templateQuery, scope: userID });
  const journeys = createRetainedQuery({ query: journeyQuery, scope: userID });
  const create = createMutation(() => ({
    mutationFn: (ownerID: string) =>
      onboardingAPI.create("google-docs-notion", installKey(ownerID, "google-docs-notion")),
    // Do not place a response into a query keyed by the currently active
    // identity. The account can switch while this request is in flight.
    onSuccess: (_, ownerID) => {
      void client.invalidateQueries({ queryKey: queryKeys.onboardingJourneys(ownerID) });
    },
  }));
  const journey = () => journeys.data()?.find((item) => item.templateId === "google-docs-notion");
  const appHref = () => {
    const target = new URL("/onboarding", getDittoAppURL());
    if (journey()) target.searchParams.set("journey", journey()!.id);
    else target.searchParams.set("template", "google-docs-notion");
    return target.href;
  };

  return (
    <div class="page" data-testid="onboarding-templates">
      <PageHeader
        kicker="Personal templates"
        title="Templates"
        description="Start a personal setup here, then continue setup in Ditto. Company templates are not available in this preview."
      />
      <Show when={!templates.isPending() && !journeys.isPending()} fallback={<LoadingRows />}>
        <Show
          when={!templates.error() && !journeys.error()}
          fallback={
            <ErrorState
              message="Unable to load templates. Try again."
              onRetry={() => {
                void templates.refetch();
                void journeys.refetch();
              }}
            />
          }
        >
          <For each={templates.data() ?? []}>
            {(template) => (
              <section class="section">
                <div class="section-head">
                  <h2>
                    <span class="section-num">01</span>
                    {template.name}
                  </h2>
                </div>
                <div
                  class="notice onboarding-template-card"
                  data-testid="template-google-docs-notion"
                >
                  <div class="body onboarding-template-body">
                    <strong>{template.agentName}</strong>
                    <p>
                      {template.description} This is a manual assistant: it does not create
                      continuous or bidirectional sync.
                    </p>
                    <p>
                      <b>Personal context only.</b> Choose Google Docs and Notion accounts in the
                      Ditto app; no credentials are stored in this console.
                    </p>
                    <div
                      class="onboarding-requirements"
                      role="list"
                      aria-label="Setup requirements"
                    >
                      <For each={journey()?.requirements ?? template.requirements}>
                        {(requirement) => (
                          <div class="onboarding-requirement" role="listitem">
                            <span class="onboarding-requirement-icon">
                              {"status" in requirement && requirement.status === "connected" ? (
                                <Check aria-hidden="true" />
                              ) : (
                                <CircleDashed aria-hidden="true" />
                              )}
                            </span>
                            <span class="onboarding-requirement-copy">
                              <strong>{requirement.label}</strong>
                              <small>
                                {"status" in requirement && requirement.status === "connected"
                                  ? "Connected"
                                  : "Needs setup in Ditto"}
                              </small>
                            </span>
                          </div>
                        )}
                      </For>
                    </div>
                    <div class="cluster onboarding-template-actions">
                      <Show when={!journey()}>
                        <Pill
                          tone="dark"
                          onClick={() => create.mutate(userID())}
                          disabled={create.isPending}
                        >
                          Create agent
                        </Pill>
                      </Show>
                      <a class="pill" href={appHref()}>
                        <ExternalLink aria-hidden="true" />
                        {journey()
                          ? journey()!.dismissed
                            ? "Resume setup in Ditto"
                            : "Continue setup in Ditto"
                          : "Preview in Ditto"}
                      </a>
                    </div>
                    <Show when={journey()}>
                      <p role="status">{journeyStatus(journey()!)}</p>
                    </Show>
                    <Show when={create.error}>
                      <p class="notice amber" role="alert">
                        {create.error instanceof Error
                          ? create.error.message
                          : "Could not create the agent."}
                      </p>
                    </Show>
                  </div>
                </div>
              </section>
            )}
          </For>
        </Show>
      </Show>
    </div>
  );
}
