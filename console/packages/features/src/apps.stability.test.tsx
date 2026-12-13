/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryKeys, type AppResponse } from "@heyditto/api-client";
import { AppDetail } from "./apps/AppsPanels";

const mocks = vi.hoisted(() => ({ publishRequest: vi.fn() }));

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    useAuth: () => ({ user: () => ({ userID: "user-1" }) }),
  };
});

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    appAPI: { ...actual.appAPI, publishRequest: mocks.publishRequest },
  };
});

afterEach(() => cleanup());

describe("AppDetail stability", () => {
  it("retains the listing draft and focused editor through a real publish-query reset", async () => {
    let resolveReset!: (value: { status: string; tagline: string; iconUrl: string }) => void;
    const resetResponse = new Promise<{ status: string; tagline: string; iconUrl: string }>(
      (resolve) => {
        resolveReset = resolve;
      },
    );
    mocks.publishRequest
      .mockResolvedValueOnce({ status: "draft", tagline: "Initial", iconUrl: "" })
      .mockReturnValueOnce(resetResponse);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const app = {
      appID: "app-1",
      name: "Stable app",
      enabled: true,
      archived: false,
      createdAt: "2026-09-09T12:00:00Z",
      metadata: { description: "Original description" },
    } as AppResponse;

    render(() => (
      <QueryClientProvider client={client}>
        <AppDetail
          app={app}
          companyId="company-1"
          companies={[]}
          canManage
          onDeleted={() => undefined}
        />
      </QueryClientProvider>
    ));
    fireEvent.click(screen.getByRole("tab", { name: "Listing & publish" }));
    const draft = (await screen.findByDisplayValue("Original description")) as HTMLTextAreaElement;
    fireEvent.input(draft, { target: { value: "Unsaved local description" } });
    draft.focus();

    const reset = client.resetQueries({ queryKey: queryKeys.appPublish("app-1") });
    await waitFor(() => expect(mocks.publishRequest).toHaveBeenCalledTimes(2));
    expect(screen.getByDisplayValue("Unsaved local description")).toBe(draft);
    expect(document.activeElement).toBe(draft);

    resolveReset({ status: "draft", tagline: "Refreshed", iconUrl: "" });
    await reset;
    expect(screen.getByDisplayValue("Unsaved local description")).toBe(draft);
    expect(document.activeElement).toBe(draft);
  });
});
