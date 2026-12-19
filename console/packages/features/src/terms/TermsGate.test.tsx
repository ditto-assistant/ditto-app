/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_DATA_CONSENT_KEY, type TermsStatus } from "@heyditto/api-client";
import { ConfirmHost } from "@heyditto/console-ui";
import { TermsGate } from "./TermsGate";

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  status: vi.fn(),
  accept: vi.fn(),
  acknowledgements: vi.fn(),
  acceptAIDataConsent: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("@heyditto/api-client", async (original) => {
  const actual = await original<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    termsAPI: {
      current: mocks.current,
      status: mocks.status,
      accept: mocks.accept,
      acknowledgements: mocks.acknowledgements,
      acceptAIDataConsent: mocks.acceptAIDataConsent,
    },
  };
});
vi.mock("@heyditto/console-core", async (original) => {
  const actual = await original<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    useAuth: () => ({ user: () => ({ userID: "user-a" }), signOut: mocks.signOut }),
  };
});

const TERMS = {
  id: 2,
  version: "2.0",
  content: "# Terms of Service\n\n### 1. Eligibility\n\nYou must be at least 18.",
};

function mount(enabled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(() => (
    <QueryClientProvider client={client}>
      <TermsGate product="Developer" enabled={enabled}>
        <div data-testid="console">console</div>
      </TermsGate>
      <ConfirmHost />
    </QueryClientProvider>
  ));
  return client;
}

beforeEach(() => {
  mocks.current.mockResolvedValue(TERMS);
  mocks.acknowledgements.mockResolvedValue([]);
  mocks.accept.mockResolvedValue({ success: true });
  mocks.acceptAIDataConsent.mockResolvedValue({ acknowledgementKey: AI_DATA_CONSENT_KEY });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TermsGate", () => {
  it("lets an account that accepted the current version straight in", async () => {
    mocks.status.mockResolvedValue({ has_accepted: true, tos_version: "2.0" } as TermsStatus);
    mount();
    await screen.findByTestId("console");
    expect(screen.queryByTestId("terms-screen")).toBeNull();
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it("asks a fresh account and records nothing until it agrees", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    mount();
    await screen.findByText("Welcome to Ditto");
    expect(screen.queryByTestId("console")).toBeNull();
    const accept = screen.getByTestId("terms-accept") as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    fireEvent.click(accept);
    expect(mocks.accept).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("terms-agree"));
    fireEvent.click(accept);
    await screen.findByTestId("console");
    expect(mocks.accept).toHaveBeenCalledWith("user-a", 2);
    expect(mocks.acceptAIDataConsent).toHaveBeenCalledTimes(1);
  });

  it("shows the canonical full text from the backend", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    mount();
    fireEvent.click(await screen.findByText("Read the full Terms of Service"));
    expect(screen.getByTestId("terms-full-text").textContent).toContain("You must be at least 18.");
  });

  it("re-asks after a version change, as an update", async () => {
    mocks.status.mockResolvedValue({ has_accepted: true, tos_version: "1.0" });
    mount();
    await screen.findByText("We've updated our Terms");
    expect(screen.queryByTestId("console")).toBeNull();
  });

  it("does not record AI consent the account already gave", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    mocks.acknowledgements.mockResolvedValue([{ acknowledgementKey: AI_DATA_CONSENT_KEY }]);
    mount();
    await screen.findByText("Welcome to Ditto");
    fireEvent.click(screen.getByTestId("terms-agree"));
    fireEvent.click(screen.getByTestId("terms-accept"));
    await screen.findByTestId("console");
    expect(mocks.acceptAIDataConsent).not.toHaveBeenCalled();
  });

  it("stays on the Terms when saving fails, and retries only what is missing", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    mocks.acceptAIDataConsent.mockRejectedValueOnce(new Error("Network down"));
    mount();
    await screen.findByText("Welcome to Ditto");
    fireEvent.click(screen.getByTestId("terms-agree"));
    fireEvent.click(screen.getByTestId("terms-accept"));
    await screen.findByTestId("terms-error");
    expect(screen.queryByTestId("console")).toBeNull();

    fireEvent.click(screen.getByTestId("terms-accept"));
    await screen.findByTestId("console");
    expect(mocks.accept).toHaveBeenCalledTimes(1);
    expect(mocks.acceptAIDataConsent).toHaveBeenCalledTimes(2);
  });

  it("offers retry instead of opening the console when the Terms cannot load", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    mocks.current.mockRejectedValue(new Error("503"));
    mount();
    // One automatic retry first, as for every console query.
    await screen.findAllByText(/couldn't load/, undefined, { timeout: 4000 });
    expect(screen.queryByTestId("console")).toBeNull();
    mocks.current.mockResolvedValue(TERMS);
    fireEvent.click(screen.getByTestId("error-retry"));
    await screen.findByText("Welcome to Ditto");
  }, 10_000);

  it("signs out when the account declines", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    mount();
    fireEvent.click(await screen.findByTestId("terms-decline"));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(mocks.signOut).toHaveBeenCalled());
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it("records AI consent from a fresh read, not an answer still loading", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    let answer!: (rows: unknown[]) => void;
    mocks.acknowledgements.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mount();
    await screen.findByText("Welcome to Ditto");
    fireEvent.click(screen.getByTestId("terms-agree"));
    fireEvent.click(screen.getByTestId("terms-accept"));
    await waitFor(() => expect(mocks.accept).toHaveBeenCalled());
    // Accepting waits for the session's own rows before deciding anything.
    expect(mocks.acceptAIDataConsent).not.toHaveBeenCalled();
    answer([{ acknowledgementKey: AI_DATA_CONSENT_KEY }]);
    await screen.findByTestId("console");
    expect(mocks.acceptAIDataConsent).not.toHaveBeenCalled();
  });

  it("does not open the console when the consent check fails", async () => {
    mocks.status.mockResolvedValue({ has_accepted: false });
    mocks.acknowledgements.mockRejectedValueOnce(new Error("Network down"));
    mount();
    await screen.findByText("Welcome to Ditto");
    fireEvent.click(screen.getByTestId("terms-agree"));
    fireEvent.click(screen.getByTestId("terms-accept"));
    await screen.findByTestId("terms-error");
    expect(screen.queryByTestId("console")).toBeNull();
    expect(mocks.acceptAIDataConsent).not.toHaveBeenCalled();
  });

  it("asks nothing when the console does not require the Terms", async () => {
    mount(false);
    await screen.findByTestId("console");
    expect(mocks.status).not.toHaveBeenCalled();
  });
});
