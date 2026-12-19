import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorState, loadProblem, QueryView } from "./states";

afterEach(() => cleanup());

describe("QueryView", () => {
  it("creates child ownership once and retains it through same-scope reset", async () => {
    const [scope] = createSignal("account-a");
    const [state, setState] = createSignal({
      isPending: false,
      isSuccess: true,
      isError: false,
      error: undefined as unknown,
      data: { label: "first" } as { label: string } | undefined,
    });
    let childRuns = 0;
    const query = {
      get isPending() {
        return state().isPending;
      },
      get isSuccess() {
        return state().isSuccess;
      },
      get isError() {
        return state().isError;
      },
      get error() {
        return state().error;
      },
      get data() {
        return state().data;
      },
      refetch: () => undefined,
    };

    render(() => (
      <QueryView query={query} scope={scope}>
        {(data) => {
          childRuns += 1;
          return <input aria-label="retained editor" value={data().label} />;
        }}
      </QueryView>
    ));

    const input = await screen.findByLabelText("retained editor");
    expect((input as HTMLInputElement).value).toBe("first");
    expect(childRuns).toBe(1);

    setState({
      isPending: true,
      isSuccess: false,
      isError: false,
      error: undefined,
      data: undefined,
    });
    expect(screen.getByLabelText("retained editor")).toBe(input);
    expect((input as HTMLInputElement).value).toBe("first");

    setState({
      isPending: false,
      isSuccess: true,
      isError: false,
      error: undefined,
      data: { label: "second" },
    });
    expect(screen.getByLabelText("retained editor")).toBe(input);
    expect((input as HTMLInputElement).value).toBe("second");
    expect(childRuns).toBe(1);

    setState({
      isPending: false,
      isSuccess: false,
      isError: true,
      error: { status: 503 },
      data: undefined,
    });
    expect(screen.getByLabelText("retained editor")).toBe(input);

    setState({
      isPending: false,
      isSuccess: false,
      isError: true,
      error: { status: 403 },
      data: undefined,
    });
    expect(screen.queryByLabelText("retained editor")).toBeNull();
    expect(screen.getByRole("alert")).not.toBeNull();
  });

  it("does not invoke children before the scoped query is ready", () => {
    const query = {
      isPending: true,
      isSuccess: false,
      isError: false,
      error: undefined,
      data: undefined as { label: string } | undefined,
      refetch: () => undefined,
    };
    let childRuns = 0;
    render(() => (
      <QueryView query={query} scope={() => "account-a"}>
        {(data) => {
          childRuns += 1;
          return <span>{data().label}</span>;
        }}
      </QueryView>
    ));
    expect(childRuns).toBe(0);
    expect(screen.getByLabelText("Loading")).not.toBeNull();
  });

  it("treats falsey values as valid scope identities", async () => {
    const query = {
      isPending: false,
      isSuccess: true,
      isError: false,
      error: undefined,
      data: { label: "zero scope" },
      refetch: () => undefined,
    };
    render(() => (
      <QueryView query={query} scope={() => 0}>
        {(data) => <span>{data().label}</span>}
      </QueryView>
    ));
    expect(await screen.findByText("zero scope")).not.toBeNull();
  });
});

describe("round 11: load errors a person can act on (member M4, M5)", () => {
  it("never shows raw browser error text", () => {
    expect(loadProblem(Object.assign(new TypeError("Failed to fetch")))).toBe(
      "Couldn't reach Ditto. Check your connection and try again.",
    );
    expect(loadProblem({ status: 503, message: "upstream connect error" })).toBe(
      "Ditto had a problem loading this. Try again in a moment.",
    );
    expect(loadProblem({ status: 404, message: "Review not found" })).toBe("Review not found");
    expect(loadProblem(undefined)).toBe("Something went wrong. Try again.");
  });

  it("shows the reference and copies it for feedback", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(() => <ErrorState message="Couldn't reach Ditto." reference="req_123" level={1} />);
    expect(screen.getByTestId("error-reference").textContent).toContain("req_123");
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
    fireEvent.click(screen.getByTestId("error-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]![0]).toContain("Reference: req_123");
    await waitFor(() => expect(screen.getByTestId("error-copy").textContent).toContain("Copied"));
  });

  it("puts focus on the region's heading after Try again succeeds", async () => {
    const [state, setState] = createSignal({
      isPending: false,
      isSuccess: false,
      isError: true,
      error: { status: 503, ref: "req_9" } as unknown,
      data: undefined as { label: string } | undefined,
    });
    const query = {
      get isPending() {
        return state().isPending;
      },
      get isSuccess() {
        return state().isSuccess;
      },
      get isError() {
        return state().isError;
      },
      get error() {
        return state().error;
      },
      get data() {
        return state().data;
      },
      refetch: () =>
        setState({
          isPending: false,
          isSuccess: true,
          isError: false,
          error: undefined,
          data: { label: "loaded" },
        }),
    };
    render(() => (
      <QueryView query={query} scope={() => "a"}>
        {(data) => <h2>{data().label}</h2>}
      </QueryView>
    ));
    expect(screen.getByTestId("error-reference").textContent).toContain("req_9");
    fireEvent.click(screen.getByTestId("error-retry"));
    const heading = await screen.findByRole("heading", { name: "loaded" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});
