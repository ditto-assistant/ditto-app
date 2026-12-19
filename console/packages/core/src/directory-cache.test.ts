import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDirectory,
  type DirectoryPerson,
  readDirectory,
  resetDirectoryCacheForTests,
  searchDirectory,
  writeDirectory,
} from "./directory-cache";

const people: DirectoryPerson[] = [
  {
    userUid: "u1",
    email: "pat@omni.test",
    name: "Pat Lee",
    handle: "pat",
    role: "owner",
    status: "active",
  },
  {
    userUid: "u2",
    email: "sam.rivera@omni.test",
    name: "Sam Rivera",
    handle: "sam",
    role: "admin",
    status: "active",
  },
  {
    userUid: "u3",
    email: "alex@omni.test",
    name: "Alex Kim",
    handle: "alexk",
    role: "member",
    status: "active",
  },
  {
    userUid: "u4",
    email: "gone@omni.test",
    name: "Gone Person",
    handle: "gone",
    role: "member",
    status: "removed",
  },
];

describe("searchDirectory", () => {
  it("matches handle, email and name prefixes and strips a leading @", () => {
    expect(searchDirectory(people, "@sa").map((p) => p.handle)).toEqual(["sam"]);
    expect(searchDirectory(people, "alex@").map((p) => p.handle)).toEqual(["alexk"]);
    expect(searchDirectory(people, "Riv").map((p) => p.handle)).toEqual(["sam"]);
    expect(searchDirectory(people, "kim").map((p) => p.handle)).toEqual(["alexk"]);
  });
  it("ranks exact handle first and never returns removed members", () => {
    const withPatty = [
      ...people,
      {
        userUid: "u5",
        email: "patty@omni.test",
        name: "Patty Q",
        handle: "patty",
        role: "member",
        status: "active",
      },
    ];
    expect(searchDirectory(withPatty, "pat").map((p) => p.handle)).toEqual(["pat", "patty"]);
    expect(searchDirectory(people, "gone")).toEqual([]);
    expect(searchDirectory(people, "")).toEqual([]);
  });
});

describe("directory cache without IndexedDB", () => {
  afterEach(() => {
    resetDirectoryCacheForTests();
    vi.unstubAllGlobals();
  });
  it("reads null and writes a snapshot without throwing", async () => {
    vi.stubGlobal("indexedDB", undefined);
    expect(await readDirectory("org")).toBeNull();
    const snapshot = await writeDirectory("org", people, () => new Date("2026-09-07T00:00:00Z"));
    expect(snapshot.fetchedAt).toBe("2026-09-07T00:00:00.000Z");
    expect(snapshot.schema).toBe(1);
    await clearDirectory("org");
  });
  it("treats a throwing accessor as absent", async () => {
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    expect(await readDirectory("org")).toBeNull();
    // restore a plain value so unstubAllGlobals can clean up
    Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: undefined });
  });
});
