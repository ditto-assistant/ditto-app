/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { type JSX, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import UpgradeHandleSection from "./UpgradeHandleSection"

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  userPending: undefined as Deferred<unknown> | undefined,
  companiesPending: undefined as Deferred<unknown> | undefined,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { Building2: Icon, Lock: Icon }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "upgrade-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
}))
vi.mock("@/components/ui/button", () => ({
  Button: (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props} />
  ),
}))
vi.mock("@/components/ui/input", () => ({
  Input: (props: JSX.InputHTMLAttributes<HTMLInputElement>) => (
    <input {...props} />
  ),
}))
vi.mock("@/components/ui/label", () => ({
  Label: (props: JSX.LabelHTMLAttributes<HTMLLabelElement>) => (
    <label {...props} />
  ),
}))
vi.mock("@/i18n", () => ({
  msg: (value: string) => value,
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  Var: (props: { children: JSX.Element }) => <>{props.children}</>,
  useT: () => (value: string) => value,
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    isSuccess: true,
    data: { features: {} },
  }),
}))
vi.mock("@/hooks/usePlanTierName", () => ({
  COMPANY_TIER: 3,
  useCompanyTierName: () => () => "Hero",
}))
vi.mock("@/hooks/useCompanies", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useCompanies")>()
  return {
    ...actual,
    useUpgradeHandleToCompany: () => ({
      isPending: false,
      mutateAsync: vi.fn(),
    }),
  }
})
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("sonner-solid", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const profile = {
  balance: 0,
  firstName: "Peyton",
  username: "sameprofile",
  handle: "sameprofile",
  subscriptionStatus: "active",
  cancelAtPeriodEnd: false,
  planTier: 3,
  preferences: {
    preferredModels: {
      mainModel: "",
      programmerModel: "",
      imageModel: "",
      imageModelSize: "",
    },
    theme: "system",
    tools: {
      imageGeneration: true,
      googleSearch: true,
      readLinks: true,
    },
  },
}
const emptyCompanies = { companies: [] }

function renderSection(client: QueryClient) {
  return render(() => (
    <QueryClientProvider client={client}>
      <Suspense fallback={<p data-testid="settings-suspended">Loading</p>}>
        <UpgradeHandleSection />
      </Suspense>
    </QueryClientProvider>
  ))
}

async function waitForPending(
  client: QueryClient,
  queryKey: readonly unknown[]
) {
  await waitFor(() =>
    expect(client.getQueryState(queryKey)).toMatchObject({
      status: "pending",
      fetchStatus: "fetching",
    })
  )
}

async function waitForSuccess(
  client: QueryClient,
  queryKey: readonly unknown[]
) {
  await waitFor(() =>
    expect(client.getQueryState(queryKey)).toMatchObject({
      status: "success",
      fetchStatus: "idle",
    })
  )
}

beforeEach(() => {
  state.userPending = undefined
  state.companiesPending = undefined
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) => {
    if (url === "/api/v2/users/upgrade-user")
      return state.userPending?.promise ?? Promise.resolve(profile)
    if (url === "/api/v5/companies")
      return state.companiesPending?.promise ?? Promise.resolve(emptyCompanies)
    return Promise.reject(new Error(`Unexpected request ${url}`))
  })
})

afterEach(() => cleanup())

describe("UpgradeHandleSection query resets", () => {
  it("retains an open focused draft through delayed user and companies resets", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    renderSection(client)

    const begin = await screen.findByRole("button", {
      name: "Convert to company",
    })
    expect(screen.getByText("Turn @sameprofile into a company")).toBeVisible()
    fireEvent.click(begin)

    const input = await screen.findByRole("textbox", {
      name: "Your new personal handle",
    })
    fireEvent.input(input, { target: { value: "unsaved_handle" } })
    input.focus()
    const originalInput = input

    const pendingUser = deferred<unknown>()
    state.userPending = pendingUser
    void client.resetQueries({ queryKey: ["user", "upgrade-user"] })
    await waitForPending(client, ["user", "upgrade-user"])

    expect(screen.queryByTestId("settings-suspended")).toBeNull()
    expect(
      screen.getByRole("textbox", { name: "Your new personal handle" })
    ).toBe(originalInput)
    expect(originalInput).toHaveValue("unsaved_handle")
    expect(document.activeElement).toBe(originalInput)

    pendingUser.resolve(profile)
    await waitForSuccess(client, ["user", "upgrade-user"])
    expect(screen.getByText("Turn @sameprofile into a company")).toBeVisible()
    expect(originalInput).toHaveValue("unsaved_handle")
    expect(document.activeElement).toBe(originalInput)

    const pendingCompanies = deferred<unknown>()
    state.companiesPending = pendingCompanies
    void client.resetQueries({ queryKey: ["companies", "upgrade-user"] })
    await waitForPending(client, ["companies", "upgrade-user"])

    expect(screen.queryByTestId("settings-suspended")).toBeNull()
    expect(
      screen.getByRole("textbox", { name: "Your new personal handle" })
    ).toBe(originalInput)
    expect(originalInput).toHaveValue("unsaved_handle")
    expect(document.activeElement).toBe(originalInput)

    pendingCompanies.resolve(emptyCompanies)
    await waitForSuccess(client, ["companies", "upgrade-user"])
    expect(screen.getByText("Turn @sameprofile into a company")).toBeVisible()
    expect(
      screen.getByRole("textbox", { name: "Your new personal handle" })
    ).toBe(originalInput)
    expect(originalInput).toHaveValue("unsaved_handle")
    expect(document.activeElement).toBe(originalInput)
    expect(screen.queryByTestId("settings-suspended")).toBeNull()
  })
})
