import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, expect, it } from "vitest";
import { DittoTree } from "./DittoTree";
import type { GraphSummary } from "./GraphCard";
afterEach(cleanup);
it("preserves an open row editor and draft when a fresh response reconstructs hierarchy objects", async () => {
  const [graphs, setGraphs] = createSignal<GraphSummary[]>([
    { appID: "g", name: "Research", kind: "ditto", slug: "research" },
  ]);
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <DittoTree
        graphs={graphs()}
        owner="pat"
        companies={[]}
        canManage={() => true}
        onChanged={() => {}}
        emptyDescription="Empty"
      />
    </QueryClientProvider>
  ));
  fireEvent.click(screen.getByRole("button", { name: "Actions for Research" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Settings" }));
  const input = screen.getByLabelText("Name") as HTMLInputElement;
  fireEvent.input(input, { target: { value: "Unsaved draft" } });
  input.focus();
  setGraphs([{ appID: "g", name: "Remote update", kind: "ditto", slug: "research" }]);
  expect(screen.getByLabelText("Name")).toBe(input);
  expect(input.value).toBe("Unsaved draft");
  expect(document.activeElement).toBe(input);
  expect(screen.getByRole("button", { name: "Actions for Remote update" })).toBeTruthy();
});
