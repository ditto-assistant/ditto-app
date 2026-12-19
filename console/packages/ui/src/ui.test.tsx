/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AccountMenu,
  ConfirmHost,
  confirm,
  LoginScreen,
  SearchSelect,
  Select,
  Switch,
  UsdInput,
  WorkspaceSwitcher,
} from "./index";

afterEach(() => cleanup());

it("preserves zero and fractional drafts in optional dollar fields", () => {
  const [usd, setUsd] = createSignal<number | null>(null);
  render(() => <UsdInput allowEmpty usd={usd()} onUsd={setUsd} />);
  const input = screen.getByRole("spinbutton") as HTMLInputElement;
  fireEvent.input(input, { target: { value: "0" } });
  expect(input.value).toBe("0");
  fireEvent.input(input, { target: { value: "0.50" } });
  expect(input.value).toBe("0.50");
  expect(usd()).toBe(0.5);
  fireEvent.blur(input);
  expect(input.value).toBe("0.5");
});

describe("Select", () => {
  it("shows the bound value even though options render after the element", () => {
    render(() => (
      <Select
        aria-label="Role"
        value="viewer"
        options={[
          { value: "owner", label: "owner" },
          { value: "viewer", label: "viewer" },
        ]}
      />
    ));
    expect((screen.getByLabelText("Role") as HTMLSelectElement).value).toBe("viewer");
  });
});

describe("SearchSelect", () => {
  const options = [
    { value: "ditto-assistant/backend", label: "ditto-assistant/backend" },
    { value: "ditto-assistant/console", label: "ditto-assistant/console" },
    { value: "acme/other", label: "acme/other" },
  ];

  it("filters options from the search box without touching the value", async () => {
    render(() => (
      <SearchSelect
        aria-label="Repository"
        value=""
        onChange={() => {}}
        placeholder="Choose a GitHub repository"
        options={options}
      />
    ));
    const list = screen.getByRole("listbox", { name: "Repository" }) as HTMLSelectElement;
    expect(list.options).toHaveLength(4); // placeholder + 3 repos
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "console" } });
    expect(list.options).toHaveLength(2); // placeholder + console
    expect(list.options[1].value).toBe("ditto-assistant/console");
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(list.options).toHaveLength(2); // placeholder + "No matches"
    expect(list.options[1].textContent).toBe("No matches");
  });

  it("selects a filtered option and reports the change", async () => {
    const onChange = vi.fn();
    render(() => (
      <SearchSelect aria-label="Repository" value="" onChange={onChange} options={options} />
    ));
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "backend" } });
    fireEvent.change(screen.getByRole("listbox", { name: "Repository" }), {
      target: { value: "ditto-assistant/backend" },
    });
    expect(onChange).toHaveBeenCalledWith("ditto-assistant/backend");
  });

  it("keeps the filter during selection and internal focus, clearing it on exit", () => {
    render(() => {
      const [value, setValue] = createSignal("");
      return (
        <SearchSelect
          aria-label="Repository"
          value={value()}
          onChange={setValue}
          options={options}
        />
      );
    });
    const search = screen.getByRole("searchbox") as HTMLInputElement;
    const list = screen.getByRole("listbox", { name: "Repository" }) as HTMLSelectElement;
    fireEvent.input(search, { target: { value: "backend" } });
    fireEvent.change(list, { target: { value: "ditto-assistant/backend" } });
    expect(search.value).toBe("backend");
    expect(list.options).toHaveLength(1);
    fireEvent.focusOut(list, { relatedTarget: search });
    expect(search.value).toBe("backend");
    fireEvent.focusOut(search, { relatedTarget: document.body });
    expect(search.value).toBe("");
    expect(list.options).toHaveLength(options.length);
  });

  it("retains the selected value and form validity when it does not match", () => {
    render(() => (
      <SearchSelect
        aria-label="Repository"
        required
        name="repository"
        value="ditto-assistant/backend"
        onChange={() => {}}
        options={options}
      />
    ));
    const search = screen.getByRole("searchbox");
    const list = screen.getByRole("listbox", { name: "Repository" }) as HTMLSelectElement;
    fireEvent.input(search, { target: { value: "console" } });
    expect(list.value).toBe("ditto-assistant/backend");
    expect(list.checkValidity()).toBe(true);
    expect(list.options).toHaveLength(2);
    fireEvent.input(search, { target: { value: "absent" } });
    expect(list.value).toBe("ditto-assistant/backend");
    expect(list.options[1].textContent).toBe("No matches");
    expect(list.size).toBeGreaterThan(1);
    fireEvent.input(search, { target: { value: "BACKEND" } });
    expect(list.options).toHaveLength(1);
  });

  it("does not call an empty loading list a failed search before typing", () => {
    render(() => (
      <SearchSelect
        aria-label="Repository"
        placeholder="Loading repositories…"
        value=""
        onChange={() => {}}
        options={[]}
      />
    ));
    expect(screen.queryByRole("option", { name: "No matches" })).toBeNull();
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "   " } });
    expect(screen.queryByRole("option", { name: "No matches" })).toBeNull();
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "repo" } });
    expect(screen.getByRole("option", { name: "No matches" })).toHaveProperty("disabled", true);
  });

  it("disables both controls and prevents Enter from submitting a containing form", () => {
    const [disabled, setDisabled] = createSignal(true);
    render(() => (
      <SearchSelect
        aria-label="Repository"
        disabled={disabled()}
        value=""
        onChange={() => {}}
        options={options}
      />
    ));
    const search = screen.getByRole("searchbox") as HTMLInputElement;
    const list = screen.getByRole("listbox", { name: "Repository" }) as HTMLSelectElement;
    expect(search.disabled).toBe(true);
    expect(list.disabled).toBe(true);
    setDisabled(false);
    expect(search.disabled).toBe(false);
    expect(list.disabled).toBe(false);
    expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);
    expect(fireEvent.keyDown(search, { key: "ArrowDown" })).toBe(true);
    expect(search.getAttribute("aria-controls")).toBe(list.id);
  });
});

const accounts = [
  {
    userID: "u1",
    email: "pat@omni.test",
    displayName: "Pat",
    emailVerified: true,
    active: true,
  },
  {
    userID: "u2",
    email: "pat.lee@mail.test",
    emailVerified: true,
    active: false,
  },
];

function renderSwitcher(overrides: Partial<Parameters<typeof WorkspaceSwitcher>[0]> = {}) {
  const handlers = { onSelect: vi.fn(), onCreate: vi.fn() };
  render(() => (
    <WorkspaceSwitcher
      selection={{ kind: "personal" }}
      companies={[
        {
          id: "c1",
          slug: "omniaura",
          name: "Omni Aura",
          kind: "company",
          role: "owner",
        },
      ]}
      {...handlers}
      {...overrides}
    />
  ));
  fireEvent.click(screen.getByTestId("context-switcher"));
  return handlers;
}

function renderAccountMenu(overrides: Partial<Parameters<typeof AccountMenu>[0]> = {}) {
  const handlers = {
    onSwitchAccount: vi.fn(),
    onRemoveAccount: vi.fn(),
    onAddAccount: vi.fn(),
    onSignOutAll: vi.fn(),
  };
  render(() => (
    <AccountMenu email="pat@omni.test" accounts={accounts} {...handlers} {...overrides} />
  ));
  fireEvent.click(screen.getByTestId("account-menu"));
  return handlers;
}

describe("WorkspaceSwitcher", () => {
  it("lists personal and organizations with one selection and reports the choice", () => {
    const handlers = renderSwitcher();
    expect(screen.getByTestId("workspace-personal").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("workspace-option").getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByTestId("account-option")).toBeNull();
    fireEvent.click(screen.getByTestId("workspace-option"));
    expect(handlers.onSelect).toHaveBeenCalledWith({
      kind: "company",
      companyId: "c1",
    });
  });

  it("uses the console's label for the personal scope and offers creation", () => {
    const handlers = renderSwitcher({ personalLabel: "All organizations" });
    expect(screen.getByTestId("workspace-personal").textContent).toContain("All organizations");
    fireEvent.click(screen.getByTestId("create-org"));
    expect(handlers.onCreate).toHaveBeenCalled();
  });
});

describe("AccountMenu", () => {
  it("shows the signed-in account once and switches to another without touching scope", () => {
    const handlers = renderAccountMenu();
    expect(screen.getAllByTestId("account-option")).toHaveLength(1);
    expect(screen.getAllByText("pat@omni.test")).toHaveLength(1);
    fireEvent.click(screen.getByRole("menuitem", { name: /pat\.lee@mail\.test/i }));
    expect(handlers.onSwitchAccount).toHaveBeenCalledWith("u2");
  });

  it("signs one account out, adds another with a provider, and signs out of everything", () => {
    const handlers = renderAccountMenu();
    fireEvent.click(screen.getByRole("button", { name: "Sign out pat.lee@mail.test" }));
    expect(handlers.onRemoveAccount).toHaveBeenCalledWith("u2");
    fireEvent.click(screen.getByTestId("account-menu"));
    fireEvent.click(screen.getByTestId("add-account"));
    fireEvent.click(screen.getByRole("button", { name: "GitHub" }));
    expect(handlers.onAddAccount).toHaveBeenCalledWith("github");
    fireEvent.click(screen.getByTestId("account-menu"));
    fireEvent.click(screen.getByTestId("sign-out"));
    expect(handlers.onRemoveAccount).toHaveBeenCalledWith("u1");
    fireEvent.click(screen.getByTestId("account-menu"));
    fireEvent.click(screen.getByTestId("sign-out-everywhere"));
    expect(handlers.onSignOutAll).toHaveBeenCalled();
  });
});

describe("ConfirmHost", () => {
  it("drops an old account's confirmation when the keyed owner changes", () => {
    const [userID, setUserID] = createSignal("account-a");
    const oldConfirm = vi.fn();
    render(() => (
      <Show when={userID()} keyed>
        {(_userID) => <ConfirmHost />}
      </Show>
    ));

    confirm({
      title: "Delete account A",
      body: <p>Old account</p>,
      onConfirm: oldConfirm,
    });
    expect(screen.getByRole("heading", { name: "Delete account A" })).toBeTruthy();

    setUserID("account-b");
    expect(screen.queryByRole("heading", { name: "Delete account A" })).toBeNull();
    expect(oldConfirm).not.toHaveBeenCalled();
  });

  it("does not let a late confirmation completion close the next owner's dialog", async () => {
    const [userID, setUserID] = createSignal("account-a");
    let resolveOld!: () => void;
    render(() => (
      <Show when={userID()} keyed>
        {(_userID) => <ConfirmHost />}
      </Show>
    ));

    confirm({
      title: "Delete account A",
      body: <p>Old account</p>,
      onConfirm: () =>
        new Promise<void>((resolve) => {
          resolveOld = resolve;
        }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    setUserID("account-b");
    confirm({
      title: "Delete account B",
      body: <p>New account</p>,
      onConfirm: vi.fn(),
    });
    resolveOld();
    await Promise.resolve();

    expect(screen.getByRole("heading", { name: "Delete account B" })).toBeTruthy();
  });
});

describe("LoginScreen", () => {
  it("lets a roster account continue without a provider round trip", () => {
    const onContinueAs = vi.fn(async () => {});
    render(() => (
      <LoginScreen
        product="Admin"
        isPending={false}
        error=""
        onSignIn={async () => {}}
        accounts={accounts.map((a) => ({ ...a, active: false }))}
        onContinueAs={onContinueAs}
      />
    ));
    expect(screen.getByText("Welcome back")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /pat\.lee@mail\.test/i }));
    expect(onContinueAs).toHaveBeenCalledWith("u2");
  });
});

/**
 * A hinted switch used to announce as its label followed by the whole hint,
 * because the hint renders inside the same <label>. Names and descriptions are
 * different things, and the endpoint privacy switches carry a sentence each.
 */
describe("Switch", () => {
  it("is named by its label and described by its hint", () => {
    render(() => (
      <Switch
        checked={false}
        onChange={() => {}}
        label="Record sessions"
        hint="Keep each session as a thread in your Ditto."
      />
    ));
    const input = screen.getByLabelText("Record sessions") as HTMLInputElement;
    expect(input.type).toBe("checkbox");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      "Keep each session as a thread in your Ditto.",
    );
  });

  it("still resolves by label when there is no hint", () => {
    render(() => <Switch checked onChange={() => {}} label="Code mode" />);
    expect((screen.getByLabelText("Code mode") as HTMLInputElement).checked).toBe(true);
  });
});
