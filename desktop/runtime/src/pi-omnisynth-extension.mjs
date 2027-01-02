import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { readBridgeToken } from "./pi-bridge-token.mjs";

// OmniSynth tools from ditto-desktop PR #29, attached only when the person has
// turned on OmniSynth access for this account. Calls go to the task's loopback
// bridge in Ditto Desktop, which holds OmniSynth's credential.
const port = process.env.DITTO_OMNISYNTH_PORT;
const token = readBridgeToken("DITTO_OMNISYNTH_TOKEN");

async function call(action, values = {}) {
  if (!port || !token) throw new Error("OmniSynth is unavailable in this session.");
  const response = await fetch(`http://127.0.0.1:${port}/omnisynth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, ...values }),
    signal: AbortSignal.timeout(action === "generate" ? 16 * 60000 : 90000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "OmniSynth action failed.");
  return { content: [{ type: "text", text: JSON.stringify(result).slice(0, 30000) }], details: result };
}

function register(pi, name, label, description, action, parameters, values = (params) => params) {
  pi.registerTool(
    defineTool({
      name,
      label,
      description,
      parameters,
      async execute(_toolCallId, params) {
        return call(action, values(params));
      },
    }),
  );
}

export default function (pi) {
  register(
    pi,
    "omnisynth_status",
    "OmniSynth status",
    "Report whether OmniSynth (the LLM-native DAW) is installed and running on this machine, what is playing, and which DAW tools omnisynth_tool can call. Call this first before any music work; its result explains how to drive the DAW.",
    "status",
    Type.Object({ includeTools: Type.Optional(Type.Boolean()) }),
  );
  register(
    pi,
    "omnisynth_generate",
    "Generate in OmniSynth",
    "Build or iterate a whole song in OmniSynth from a prompt and optional attachment file paths. Takes one to several minutes; the user watches it happen in OmniSynth.",
    "generate",
    Type.Object({
      prompt: Type.String(),
      attachments: Type.Optional(Type.Array(Type.String())),
      mode: Type.Optional(Type.Union([Type.Literal("new"), Type.Literal("iterate")])),
    }),
  );
  register(
    pi,
    "omnisynth_tool",
    "OmniSynth tool",
    "Call one OmniSynth DAW tool by name with its arguments. omnisynth_status lists them with descriptions.",
    "tool",
    Type.Object({ name: Type.String(), arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown())) }),
  );
  register(
    pi,
    "omnisynth_state",
    "OmniSynth song state",
    "Read the current OmniSynth song: tempo, key, tracks, sections, arrangement, modulations and evolution rules.",
    "state",
    Type.Object({}),
    () => ({}),
  );
  register(
    pi,
    "omnisynth_launch",
    "Launch OmniSynth",
    "Open OmniSynth when it is installed but not running, optionally with a prompt to start generating immediately.",
    "launch",
    Type.Object({ prompt: Type.Optional(Type.String()) }),
  );
}
