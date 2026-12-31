const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Ajv = require("ajv");
const { buildCatalog, callEngine, pointerRefusal } = require("../src/computer-engine.cjs");
const { tools: engineTools } = require("./fixtures/cua-driver-tools.json");

const ajv = new Ajv({ strict: false });
const engineSchema = new Map(
  engineTools.map((tool) => [tool.name, ajv.compile(tool.inputSchema)]),
);
const catalog = buildCatalog(engineTools);
const catalogSchema = new Map(catalog.map((tool) => [tool.name, ajv.compile(tool.inputSchema)]));

async function send(name, args) {
  const calls = [];
  const result = await callEngine(
    async (engineName, engineArgs) => {
      calls.push([engineName, engineArgs]);
      return { content: [{ type: "text", text: "done" }], structuredContent: {} };
    },
    name,
    args,
  );
  return { calls, result };
}

// Independent of the adapter: would the engine move the real mouse pointer?
// Desktop-wide input does, and so does foreground pointer input.
function movesRealPointer(name, args) {
  if (args.target !== undefined || (args.scope !== undefined && args.scope !== "window"))
    return true;
  const pointer = ["click", "drag"].includes(name);
  const aimed = ["type_text", "press_key"].includes(name) && ("x" in args || "y" in args);
  if (pointer || aimed) return args.delivery_mode !== "background";
  return name === "hover" && args.delivery_mode === "foreground";
}

test("no tool and argument combination can move the real mouse pointer", async () => {
  const names = [...catalog.map((tool) => tool.name), "hover", "click", "drag"];
  const point = { x: 10, y: 20 };
  const line = { from_x: 1, from_y: 1, to_x: 5, to_y: 5 };
  let reached = 0;
  for (const name of new Set(names))
    for (const delivery_mode of [undefined, "background", "foreground", "Foreground", "", null, 1])
      for (const scope of [undefined, "window", "desktop", "auto", "", null])
        for (const target of [undefined, { kind: "desktop" }, null])
          for (const position of [{}, point, line]) {
            const args = { pid: 42, window_id: 7, text: "a", key: "a", keys: ["cmd", "a"], ...position };
            if (delivery_mode !== undefined) args.delivery_mode = delivery_mode;
            if (scope !== undefined) args.scope = scope;
            if (target !== undefined) args.target = target;
            const { calls } = await send(name, args);
            for (const [engineName, engineArgs] of calls) {
              reached++;
              assert.equal(
                movesRealPointer(engineName, engineArgs),
                false,
                `${name} ${JSON.stringify(args)} sent ${JSON.stringify(engineArgs)}`,
              );
            }
          }
  assert.ok(reached > 100, "allowed calls must still reach the engine");
});

test("a forbidden pointer request is refused with a reason and never sent", async () => {
  for (const [name, args] of [
    ["click", { x: 5, y: 5, scope: "desktop" }],
    ["click", { pid: 42, x: 5, y: 5, delivery_mode: "foreground" }],
    ["right_click", { pid: 42, x: 5, y: 5, delivery_mode: "foreground" }],
    ["drag", { pid: 42, from_x: 1, from_y: 1, to_x: 2, to_y: 2, delivery_mode: "foreground" }],
    ["type_text", { pid: 42, x: 1, y: 1, text: "a", delivery_mode: "foreground" }],
    ["scroll", { direction: "down", scope: "desktop" }],
  ]) {
    const { calls, result } = await send(name, args);
    assert.deepEqual(calls, []);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "real_pointer_protected");
    assert.match(result.content[0].text, /never moves the real mouse pointer/);
  }
  assert.equal(pointerRefusal("scroll", { pid: 1, x: 1, y: 1, delivery_mode: "foreground" }), null);
});

test("a caller cannot make the engine write a file", async () => {
  for (const [name, args] of [
    ["get_window_state", { pid: 1, window_id: 2, screenshot_out_file: "/tmp/x.png" }],
    ["get_desktop_state", { screenshot_out_file: "/tmp/x.png" }],
    ["click", { pid: 1, debug_image_out: "/tmp/x.png" }],
  ]) {
    const { calls, result } = await send(name, args);
    assert.deepEqual(calls, []);
    assert.equal(result.structuredContent.code, "file_output_refused");
  }
});

test("the engine's sealed policy names only tools the adapter uses", () => {
  const policy = fs.readFileSync(
    path.join(__dirname, "../native-src/computer-use/engine-policy.yaml"),
    "utf8",
  );
  const allowed = new Set(
    [
      ...policy.matchAll(/^    - ([a-z_]+)$/gm),
      ...policy.matchAll(/^    - tool: ([a-z_]+)$/gm),
    ].map((match) => match[1]),
  );
  allowed.delete("start_session");
  allowed.delete("end_session");
  assert.deepEqual([...allowed].sort(), engineTools.map((tool) => tool.name).sort());
  assert.equal(policy.match(/(screenshot_out_file|debug_image_out): .*allowed: \[\]/g).length, 2);
  // Pointer tools must sit behind constraints, never in the unconditional list.
  const unconditional = policy.slice(policy.indexOf("  tools:"), policy.indexOf("  rules:"));
  assert.doesNotMatch(unconditional, /click|drag|hover|scroll|type_text|press_key/);
  assert.doesNotMatch(policy, /delivery_mode:.*foreground/);
});

test("stable names keep working and reach the engine in its own vocabulary", async () => {
  const session = "s";
  const cases = [
    [
      "click",
      { pid: 42, window_id: 7, x: 1, y: 2 },
      ["click", { delivery_mode: "background", pid: 42, window_id: 7, x: 1, y: 2 }],
    ],
    [
      "double_click",
      { pid: 42, window_id: 7, x: 1, y: 2 },
      ["click", { delivery_mode: "background", pid: 42, window_id: 7, x: 1, y: 2, count: 2 }],
    ],
    [
      "right_click",
      { pid: 42, window_id: 7, element_token: "s00000001:3" },
      ["click", { delivery_mode: "background", pid: 42, element_token: "s00000001:3", button: "right" }],
    ],
    [
      "hotkey",
      { pid: 42, keys: ["cmd", "shift", "z"] },
      ["press_key", { pid: 42, key: "z", modifiers: ["cmd", "shift"] }],
    ],
    [
      "click",
      { pid: 42, window_id: 7, menu: ["File", "Save"] },
      ["invoke_menu", { pid: 42, window_id: 7, path: ["File", "Save"] }],
    ],
    ["move_cursor", { x: 5, y: 6 }, ["hover", { x: 5, y: 6 }]],
    ["get_screen_size", {}, ["get_desktop_state", { metadata_only: "display" }]],
    ["get_cursor_position", {}, ["get_desktop_state", { metadata_only: "pointer" }]],
  ];
  for (const [name, args, [engineName, engineArgs]] of cases) {
    const accepts = catalogSchema.get(name);
    assert.ok(accepts(args), `${name}: ${ajv.errorsText(accepts.errors)}`);
    const { calls } = await send(name, { ...args, session });
    assert.deepEqual(calls, [[engineName, { ...engineArgs, session }]]);
    const valid = engineSchema.get(engineName);
    assert.ok(valid(calls[0][1]), `${engineName}: ${ajv.errorsText(valid.errors)}`);
  }
  const { calls } = await send("get_accessibility_tree", { session });
  assert.deepEqual(calls.map(([name]) => name), ["list_apps", "list_windows"]);
  for (const menu of [["Apple", "Shut Down…"], [" Apple ", "System Settings…"], ["File"], "File"])
    await assert.rejects(send("click", { pid: 42, window_id: 7, menu }), /app's own menus/);
  await assert.rejects(send("hotkey", { pid: 1, keys: [] }), /modifiers/);
});

test("the catalog never offers real-pointer, desktop-wide or host-only options", () => {
  for (const tool of catalog) {
    const { properties } = tool.inputSchema;
    for (const hidden of ["scope", "target", "session", "debug_image_out", "screenshot_out_file"])
      assert.equal(hidden in properties, false, `${tool.name}.${hidden}`);
    if (["click", "double_click", "right_click", "drag"].includes(tool.name)) {
      assert.deepEqual(properties.delivery_mode.enum, ["background"]);
      assert.ok(tool.inputSchema.required.includes("pid"));
    }
  }
  assert.deepEqual(
    buildCatalog([{ name: "kill_app", inputSchema: {} }, { name: "set_config", inputSchema: {} }]),
    [],
  );
});

test("results keep Ditto's verified flag and replace advice to use the foreground", async () => {
  const reply = (structuredContent, text = "ok") =>
    callEngine(
      async () => ({ content: [{ type: "text", text }], structuredContent }),
      "click",
      { pid: 1 },
    );
  assert.equal((await reply({ effect: "confirmed" })).structuredContent.verified, true);
  assert.equal((await reply({ effect: "unverifiable" })).structuredContent.verified, false);
  assert.equal((await reply({})).structuredContent.verified, undefined);
  const hinted = await reply({ effect: "suspected_noop" }, "Retry with delivery_mode foreground.");
  assert.match(hinted.content.at(-1).text, /computer_bring_to_front/);
  assert.equal((await reply({})).content.length, 1);
});

test("the engine's own tool list yields usable inputs and marks looking as read-only", () => {
  const looks = catalog.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name);
  assert.deepEqual(looks, [
    "list_apps",
    "list_windows",
    "get_window_state",
    "get_desktop_state",
    "get_accessibility_tree",
    "get_screen_size",
    "get_cursor_position",
    "move_cursor",
  ]);
  const properties = (name) =>
    Object.keys(catalog.find((tool) => tool.name === name).inputSchema.properties);
  for (const key of ["pid", "element_token", "x", "y", "menu"])
    assert.ok(properties("click").includes(key), key);
  assert.ok(properties("type_text").includes("text"));
  assert.throws(
    () => buildCatalog(engineTools.map(({ inputSchema, ...tool }) => ({ ...tool, input_schema: inputSchema }))),
    /unsupported tool profile/,
  );
});

test("an unconfirmed drop asks for a look first, then names another way", async () => {
  const drop = { isError: true, content: [{ type: "text", text: "foreground" }], structuredContent: { effect: "no_drop" } };
  const result = await callEngine(async () => drop, "drag", { pid: 1, window_id: 2 });
  assert.match(result.content.at(-1).text, /Inspect the window before.*cmd\+option\+v/);
  assert.doesNotMatch(result.content.map((part) => part.text).join(), /bring_to_front/);
});

test("typing into a window that is not in front says how to finish a rename", async () => {
  const refused = { isError: true, content: [], structuredContent: { code: "window_not_key", effect: "refused" } };
  for (const [name, args] of [
    ["type_text", { pid: 1, window_id: 2, text: "Box" }],
    ["click", { pid: 1, window_id: 2, menu: ["File", "New Folder"] }],
  ]) {
    const result = await callEngine(async () => refused, name, args);
    assert.match(result.content.at(-1).text, /computer_bring_to_front/);
  }
});
