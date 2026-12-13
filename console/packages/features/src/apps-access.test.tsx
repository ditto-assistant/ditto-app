/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResponse, AppSharesResponse } from "@heyditto/api-client";
import { APIError } from "@heyditto/console-core";
import { ConfirmHost, Toaster } from "@heyditto/console-ui";
import { AppAccessPanel, EXTERNAL_SHARE_CODE } from "./apps/AppAccessPanel";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  shares: vi.fn(),
  share: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock("@heyditto/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    appAPI: {
      ...actual.appAPI,
      update: mocks.update,
      shares: mocks.shares,
      share: mocks.share,
      revokeShare: mocks.revoke,
    },
  };
});

function app(access: AppResponse["access"]): AppResponse {
  return {
    appID: "acme-tool",
    name: "Acme Tool",
    slug: "acme-tool",
    kind: "app",
    parentAppID: "",
    enabled: true,
    archived: false,
    createdAt: "2026-09-01T00:00:00Z",
    access,
  };
}

const sharesWith = (over: Partial<AppSharesResponse> = {}): AppSharesResponse => ({
  visibility: "shared",
  externalCount: 1,
  shares: [
    {
      createdAt: "2026-09-30T00:00:00Z",
      subjectType: "user",
      subjectId: "uid-sam",
      email: "sam@contractor.example",
      companyName: "",
      external: true,
    },
  ],
  ...over,
});

function mount(subject: AppResponse) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onSaved = vi.fn();
  render(() => (
    <QueryClientProvider client={client}>
      <Toaster />
      <ConfirmHost />
      <AppAccessPanel app={subject} companyName="Acme" canManage onSaved={onSaved} />
    </QueryClientProvider>
  ));
  return { onSaved };
}

describe("app access panel", () => {
  beforeEach(() => {
    mocks.update.mockReset().mockResolvedValue(app(undefined));
    mocks.shares.mockReset().mockResolvedValue(sharesWith());
    mocks.share.mockReset();
    mocks.revoke.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it("flags external shares and warns about them", async () => {
    mount(app({ visibility: "shared", clientType: "server", trusted: false }));
    expect(await screen.findByText("External")).toBeTruthy();
    const banner = screen.getByText(/1 share is outside Acme/).closest(".notice")!;
    expect(banner.textContent).toContain("sam@contractor.example");
  });

  it("asks before sharing outside the organization, then acknowledges", async () => {
    mocks.shares.mockResolvedValue(
      sharesWith({ visibility: "internal", shares: [], externalCount: 0 }),
    );
    mocks.share
      .mockRejectedValueOnce(new APIError(409, "outside", EXTERNAL_SHARE_CODE))
      .mockResolvedValueOnce(sharesWith());
    mount(app({ visibility: "internal", clientType: "server", trusted: false }));
    const input = screen.getByLabelText(/Email or organization handle/) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "sam@contractor.example" } });
    fireEvent.click(screen.getByRole("button", { name: /Share$/ }));
    expect(await screen.findByText("Share outside Acme?")).toBeTruthy();
    expect(screen.getByText("This app becomes shared.")).toBeTruthy();
    expect(mocks.share).toHaveBeenCalledTimes(1);
    expect(mocks.share.mock.calls[0]).toEqual([
      "acme-tool",
      { email: "sam@contractor.example" },
      false,
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Share externally" }));
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(2));
    expect(mocks.share.mock.calls[1]).toEqual([
      "acme-tool",
      { email: "sam@contractor.example" },
      true,
    ]);
  });

  it("the confirmation and its retry name the recipient that was submitted, not the edited input", async () => {
    mocks.shares.mockResolvedValue(
      sharesWith({ visibility: "internal", shares: [], externalCount: 0 }),
    );
    let reject: (cause: unknown) => void = () => {};
    mocks.share
      .mockImplementationOnce(() => new Promise((_, no) => (reject = no)))
      .mockResolvedValueOnce(sharesWith());
    mount(app({ visibility: "internal", clientType: "server", trusted: false }));
    const input = screen.getByLabelText(/Email or organization handle/) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "sam@contractor.example" } });
    fireEvent.click(screen.getByRole("button", { name: /Share$/ }));
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    fireEvent.input(input, { target: { value: "someone@else.example" } });
    reject(new APIError(409, "outside", EXTERNAL_SHARE_CODE));
    const dialog = (await screen.findByText("Share outside Acme?")).closest("[role=dialog]")!;
    expect(dialog.textContent).toContain("sam@contractor.example");
    expect(dialog.textContent).not.toContain("someone@else.example");
    fireEvent.click(screen.getByRole("button", { name: "Share externally" }));
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(2));
    expect(mocks.share.mock.calls[1]).toEqual([
      "acme-tool",
      { email: "sam@contractor.example" },
      true,
    ]);
  });

  it("keeps a newer recipient draft when an earlier share succeeds", async () => {
    mocks.share.mockResolvedValue(sharesWith());
    mount(app({ visibility: "shared", clientType: "server", trusted: false }));
    const input = screen.getByLabelText(/Email or organization handle/) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "first@acme.example" } });
    fireEvent.click(screen.getByRole("button", { name: /Share$/ }));
    fireEvent.input(input, { target: { value: "second@acme.example" } });
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(input.value).toBe("second@acme.example");
  });

  it("announces the external-share notice as a status", async () => {
    mount(app({ visibility: "shared", clientType: "server", trusted: false }));
    const notice = (await screen.findByText(/1 share is outside Acme/)).closest("[role=status]");
    expect(notice).toBeTruthy();
  });

  it("Enter while a share is in flight does not send it twice", async () => {
    mocks.share.mockImplementation(() => new Promise(() => {}));
    mount(app({ visibility: "shared", clientType: "server", trusted: false }));
    const input = screen.getByLabelText(/Email or organization handle/) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "sam@contractor.example" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mocks.share).toHaveBeenCalledTimes(1);
  });

  it("an organization handle shares by slug", async () => {
    mocks.share.mockResolvedValue(sharesWith());
    mount(app({ visibility: "shared", clientType: "server", trusted: false }));
    const input = screen.getByLabelText(/Email or organization handle/) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "@partner" } });
    fireEvent.click(screen.getByRole("button", { name: /Share$/ }));
    await waitFor(() => expect(mocks.share).toHaveBeenCalled());
    expect(mocks.share.mock.calls[0]).toEqual(["acme-tool", { companySlug: "partner" }, false]);
  });

  it("narrowing the audience warns that people are signed out", async () => {
    mount(app({ visibility: "shared", clientType: "server", trusted: false }));
    fireEvent.click(screen.getByRole("button", { name: "Internal" }));
    expect(await screen.findByText("Make Acme Tool internal?")).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Make internal" }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("acme-tool", { visibility: "internal" }),
    );
  });

  it("widening internal to shared needs no confirmation", async () => {
    mount(app({ visibility: "internal", clientType: "server", trusted: false }));
    fireEvent.click(screen.getByRole("button", { name: "Shared" }));
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("acme-tool", { visibility: "shared" }),
    );
  });

  it("a public app has no share list", async () => {
    mount(app({ visibility: "public", clientType: "public", trusted: false }));
    expect(screen.queryByText("Shared with")).toBeNull();
    expect(screen.getByText("Anyone with a Ditto account can sign in.")).toBeTruthy();
  });

  it("trust toggles for members", async () => {
    mount(app({ visibility: "internal", clientType: "server", trusted: false }));
    fireEvent.click(screen.getByRole("switch", { name: /Trusted by Acme/ }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("acme-tool", { trusted: true }));
  });

  it("an internal app's kept shares read as paused, with no external banner", async () => {
    mocks.shares.mockResolvedValue(sharesWith({ visibility: "internal" }));
    mount(app({ visibility: "internal", clientType: "server", trusted: false }));
    expect(await screen.findByText(/these shares are paused/)).toBeTruthy();
    expect(screen.getByText("External")).toBeTruthy();
    expect(screen.queryByText(/share is outside/)).toBeNull();
  });
});
