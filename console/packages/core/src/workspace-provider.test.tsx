import { cleanup, render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, it } from "vitest";
import { WorkspaceProvider, useWorkspace, type WorkspaceCompany } from "./workspace";
afterEach(cleanup);
it("keeps a selected company scope while unresolved and fails closed until its role is known", () => {
  const [companies, setCompanies] = createSignal<WorkspaceCompany[]>([]);
  const [ready, setReady] = createSignal(false);
  let workspace!: ReturnType<typeof useWorkspace>;
  const Probe = () => {
    workspace = useWorkspace();
    return null;
  };
  render(() => (
    <WorkspaceProvider
      console="test"
      userID="test-user"
      companies={companies}
      companiesReady={ready}
    >
      <Probe />
    </WorkspaceProvider>
  ));
  workspace.select({ kind: "company", companyId: "org" });
  expect(workspace.companyId()).toBe("org");
  expect(workspace.canManage()).toBe(false);
  setCompanies([{ id: "org", slug: "org", name: "Org", kind: "company", role: "owner" }]);
  setReady(true);
  expect(workspace.canManage()).toBe(true);
  setCompanies([{ id: "org", slug: "org", name: "Org", kind: "company", role: "member" }]);
  expect(workspace.canManage()).toBe(false);
  setCompanies([]);
  expect(workspace.selection()).toEqual({ kind: "personal" });
  expect(workspace.companyId()).toBe("");
});

it("a workspace chosen in one simulator scenario does not carry into another (round 15)", () => {
  const key = "ditto:console:test:workspace:test-user";
  const org: WorkspaceCompany[] = [
    { id: "org", slug: "org", name: "Org", kind: "company", role: "owner" },
  ];
  const mount = (scenario: string) => {
    window.history.replaceState(null, "", `/review?scenario=${scenario}`);
    let workspace!: ReturnType<typeof useWorkspace>;
    const Probe = () => {
      workspace = useWorkspace();
      return null;
    };
    const view = render(() => (
      <WorkspaceProvider
        console="test"
        userID="test-user"
        companies={() => org}
        companiesReady={() => true}
      >
        <Probe />
      </WorkspaceProvider>
    ));
    const id = workspace.companyId();
    view.unmount();
    return id;
  };
  localStorage.clear();
  mount("org-owner");
  localStorage.setItem(key, JSON.stringify({ kind: "company", companyId: "org" }));
  // The same scenario again keeps the choice…
  expect(mount("org-owner")).toBe("org");
  // …another scenario starts from its own landing, not org-owner's pick.
  expect(mount("month-boundary")).toBe("");
  window.history.replaceState(null, "", "/");
});
