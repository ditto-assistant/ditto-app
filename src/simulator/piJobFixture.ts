import type { AgentJobEvent } from "@/api/agentJobs"

/**
 * A real pi run's recorded events and stored output, from a Ditto Code task on
 * a preview backend (job 0550387e, 2026-09-28), with long tool observations
 * cut to 400 characters. Kept verbatim otherwise: pi's `Assistant` and
 * `Reasoning` fragments are split exactly where the harness split them, and
 * `output` is exactly what the backend stored — the tail of pi's session
 * log, not the answer.
 */
export const PI_JOB_PROMPT =
  "Write 4 small Python scripts one at a time (w.py, x.py, y.py, z.py, each printing a different number), running each right after writing it."

export const PI_JOB_EVENTS: AgentJobEvent[] = [
  {
    id: 285602,
    jobId: "pi-job",
    eventType: "startup_phase",
    payload: {
      label: "Container started",
      phase: "container_started",
    },
    createdAt: "2026-09-28T09:51:21.190123+02:00",
  },
  {
    id: 285603,
    jobId: "pi-job",
    eventType: "startup_phase",
    payload: {
      label: "Preparing workspace",
      phase: "preparing_workspace",
    },
    createdAt: "2026-09-28T09:51:21.459158+02:00",
  },
  {
    id: 285604,
    jobId: "pi-job",
    eventType: "status_change",
    payload: {
      message: "Loading your project files...",
      status: "running",
    },
    createdAt: "2026-09-28T09:51:21.697995+02:00",
  },
  {
    id: 285605,
    jobId: "pi-job",
    eventType: "startup_phase",
    payload: {
      label: "Agent ready",
      phase: "ready",
    },
    createdAt: "2026-09-28T09:51:22.816361+02:00",
  },
  {
    id: 285606,
    jobId: "pi-job",
    eventType: "status_change",
    payload: {
      message: "pi starting...",
      status: "running",
    },
    createdAt: "2026-09-28T09:51:23.054321+02:00",
  },
  {
    id: 285607,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "queries": [\n    "fibonacci-generator project conventions previous runs w.py x.py y.py z.py scripts",\n    "fibonacci-generator Python printing numbers task"\n  ],\n  "limit": 5\n}',
      label: "search_memories",
    },
    createdAt: "2026-09-28T09:51:32.129653+02:00",
  },
  {
    id: 285608,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        '{"memories":[{"id":"a1c61f27-e35c-465f-95d4-f2fcb8b7e99a","timestamp":"2026-09-28 9:49AM CEST","title":"Fibonacci Generator Hello Script","source":"ditto-code","sourceContext":"project fibonacci-generator","preview":"The fibonacci-generator workspace contains only ditto.json; Git is unavailable, and the next step is to create and run hello.py.","match":"both","charLen":242},{"id":"ed35852d-0fe6-4b',
      label: "search_memories",
    },
    createdAt: "2026-09-28T09:51:32.924559+02:00",
  },
  {
    id: 285609,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "ids": [\n    "a1c61f27-e35c-465f-95d4-f2fcb8b7e99a"\n  ]\n}',
      label: "fetch_memories",
    },
    createdAt: "2026-09-28T09:51:34.894235+02:00",
  },
  {
    id: 285610,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        '{"memories":[{"subjects":[{"id":"2ba1835e-5798-4b12-8cdc-9ac7bdc7796a","name":"Python Hello Script"},{"id":"ada9f677-c7c0-4219-b815-ba75237af666","name":"Git repository status"}],"id":"a1c61f27-e35c-465f-95d4-f2fcb8b7e99a","timestamp":"2026-09-28 9:49AM CEST","source":"ditto-code","sourceContext":"project fibonacci-generator","content":"source=ditto-code; sourceContext=project fibonacci-generator.',
      label: "fetch_memories",
    },
    createdAt: "2026-09-28T09:51:35.572627+02:00",
  },
  {
    id: 285611,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "command": "ls -la fibonacci-generator && find fibonacci-generator -maxdepth 2 -type f -print && if git -C fibonacci-generator rev-parse --is-inside-work-tree >/dev/null 2>&1; then git -C fibonacci-generator status --short; else echo \'No git repository\'; fi",\n  "timeout": 10\n}',
      label: "bash",
    },
    createdAt: "2026-09-28T09:51:37.971828+02:00",
  },
  {
    id: 285612,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        "total 8\ndrwxr-xr-x 2 root root  80 Sep 28 07:51 .\ndrwxr-xr-x 3 root root  80 Sep 28 07:51 ..\n-rw-r--r-- 1 root root 116 Jan  1  1970 ditto.json\n-rw-r--r-- 1 root root  66 Jan  1  1970 hello.py\nfibonacci-generator/ditto.json\nfibonacci-generator/hello.py\nNo git repository\n",
      label: "bash",
    },
    createdAt: "2026-09-28T09:51:38.176843+02:00",
  },
  {
    id: 285613,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        "**Choosing Fibonacci numbers**\n\nI need to choose distinct Fibonacci numbers: 1, 2, 3, and 5. I’m thinking about printing these in a format like “1 x 2 y 3 z 5”. Before I jump into a new subtask or decision, I wonder if I should do a quick search again",
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:51:41.184754+02:00",
  },
  {
    id: 285614,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        ". I know that might be unnecessary for something simple, but the user mentioned “regularly,” so maybe it’s best to just tackle this task now.",
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:51:41.646125+02:00",
  },
  {
    id: 285615,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "queries": [\n    "fibonacci-generator conventions fibonacci sequence print numbers w x y z"\n  ],\n  "limit": 3\n}',
      label: "search_memories",
    },
    createdAt: "2026-09-28T09:51:41.85253+02:00",
  },
  {
    id: 285616,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        '{"memories":[{"id":"a1c61f27-e35c-465f-95d4-f2fcb8b7e99a","timestamp":"2026-09-28 9:49AM CEST","title":"Fibonacci Generator Hello Script","source":"ditto-code","sourceContext":"project fibonacci-generator","preview":"The fibonacci-generator workspace contains only ditto.json; Git is unavailable, and the next step is to create and run hello.py.","match":"both","charLen":242},{"id":"ed35852d-0fe6-4b',
      label: "search_memories",
    },
    createdAt: "2026-09-28T09:51:42.535029+02:00",
  },
  {
    id: 285617,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "path": "fibonacci-generator/w.py",\n  "content": "print(1)\\n"\n}',
      label: "write",
    },
    createdAt: "2026-09-28T09:51:44.65361+02:00",
  },
  {
    id: 285618,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "Successfully wrote to fibonacci-generator/w.py",
      label: "write",
    },
    createdAt: "2026-09-28T09:51:44.860165+02:00",
  },
  {
    id: 285619,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "command": "python3 fibonacci-generator/w.py",\n  "timeout": 10\n}',
      label: "bash",
    },
    createdAt: "2026-09-28T09:51:46.148352+02:00",
  },
  {
    id: 285620,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "1\n",
      label: "bash",
    },
    createdAt: "2026-09-28T09:51:46.357298+02:00",
  },
  {
    id: 285621,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "path": "fibonacci-generator/x.py",\n  "content": "print(2)\\n"\n}',
      label: "write",
    },
    createdAt: "2026-09-28T09:51:48.600874+02:00",
  },
  {
    id: 285622,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "Successfully wrote to fibonacci-generator/x.py",
      label: "write",
    },
    createdAt: "2026-09-28T09:51:48.805676+02:00",
  },
  {
    id: 285623,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "command": "python3 fibonacci-generator/x.py",\n  "timeout": 10\n}',
      label: "bash",
    },
    createdAt: "2026-09-28T09:51:50.259528+02:00",
  },
  {
    id: 285624,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "2\n",
      label: "bash",
    },
    createdAt: "2026-09-28T09:51:50.465449+02:00",
  },
  {
    id: 285625,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        "**Evaluating checkpoint strategy**\n\nI’m contemplating my progress right now. I’ve got two scripts working, but no Git repo to make",
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:51:53.876336+02:00",
  },
  {
    id: 285626,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        ' a commit. The user wants a way to keep track of checkpoints, but since Git isn’t available, I might need to skip committing. The tool vendorId seems arbitrary with "ditto-code',
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:51:54.28645+02:00",
  },
  {
    id: 285627,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '" feeding in consistent content. Maybe I can consider whether to skip the interim steps. I should check with the user throughout the task about saving options.',
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:51:54.689643+02:00",
  },
  {
    id: 285628,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "content": "source=ditto-code; sourceContext=project fibonacci-generator. Created w.py (prints 1) and x.py (prints 2), ran each immediately after writing successfully. Next create/run y.py and z.py. Folder has no git repository, so cannot commit without initializing (not requested).",\n  "vendorId": "ditto-code"\n}',
      label: "save_memory",
    },
    createdAt: "2026-09-28T09:51:54.89402+02:00",
  },
  {
    id: 285629,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        '{"detail":"a memory with this source and vendorId already exists; nothing was written","id":"","status":"duplicate"}',
      label: "save_memory",
    },
    createdAt: "2026-09-28T09:51:55.742366+02:00",
  },
  {
    id: 285630,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        "**Resolving vendor ID errors**\n\nI’ve run into an issue with a duplicate vendor ID. I need to ensure that each vendor ID is unique to avoid this error. When an error occurs, I'll save both the error details and the current state. It’s",
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:51:59.825932+02:00",
  },
  {
    id: 285631,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        " clear I should handle this properly, keeping in mind that there are no files or Git involved. I must remember not to mix things up and focus on using unique",
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:52:00.483481+02:00",
  },
  {
    id: 285632,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content: " identifiers",
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:52:00.689199+02:00",
  },
  {
    id: 285633,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content: " for each vendor ID to prevent issues.",
      label: "Reasoning",
    },
    createdAt: "2026-09-28T09:52:00.895661+02:00",
  },
  {
    id: 285634,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "content": "source=ditto-code; sourceContext=project fibonacci-generator. w.py prints 1 and x.py prints 2; both run immediately after writing. Initial memory save returned duplicate vendorId; retrying with a unique checkpoint ID. Next create/run y.py and z.py. No git repository exists, so commit is unavailable without initialization (not requested).",\n  "vendorId": "fibonacci-generator-four-scripts-checkpoint-2"\n}',
      label: "save_memory",
    },
    createdAt: "2026-09-28T09:52:01.10275+02:00",
  },
  {
    id: 285635,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        '{"id":"f2c44567-c503-48a6-b906-ec9e81ac592a","recallNotice":"You saved without searching memory first in this session, and existing memories are already close to what you wrote. Read the relatedMemories below: if one already covers this, call update_memory to merge rather than leaving two copies; if one contradicts it, update the stale one. Search before saving next time.","relatedMemories":[{"id"',
      label: "save_memory",
    },
    createdAt: "2026-09-28T09:52:01.669758+02:00",
  },
  {
    id: 285636,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "path": "fibonacci-generator/y.py",\n  "content": "print(3)\\n"\n}',
      label: "write",
    },
    createdAt: "2026-09-28T09:52:05.28512+02:00",
  },
  {
    id: 285637,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "Successfully wrote to fibonacci-generator/y.py",
      label: "write",
    },
    createdAt: "2026-09-28T09:52:05.490755+02:00",
  },
  {
    id: 285638,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "command": "python3 fibonacci-generator/y.py",\n  "timeout": 10\n}',
      label: "bash",
    },
    createdAt: "2026-09-28T09:52:06.686197+02:00",
  },
  {
    id: 285639,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "3\n",
      label: "bash",
    },
    createdAt: "2026-09-28T09:52:06.89306+02:00",
  },
  {
    id: 285640,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "path": "fibonacci-generator/z.py",\n  "content": "print(5)\\n"\n}',
      label: "write",
    },
    createdAt: "2026-09-28T09:52:08.17929+02:00",
  },
  {
    id: 285641,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "Successfully wrote to fibonacci-generator/z.py",
      label: "write",
    },
    createdAt: "2026-09-28T09:52:08.386246+02:00",
  },
  {
    id: 285642,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "command": "python3 fibonacci-generator/z.py",\n  "timeout": 10\n}',
      label: "bash",
    },
    createdAt: "2026-09-28T09:52:09.713014+02:00",
  },
  {
    id: 285643,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content: "5\n",
      label: "bash",
    },
    createdAt: "2026-09-28T09:52:09.922898+02:00",
  },
  {
    id: 285644,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "queries": [\n    "fibonacci-generator-four-scripts-checkpoint-2 w.py x.py y.py z.py progress"\n  ],\n  "limit": 3\n}',
      label: "search_memories",
    },
    createdAt: "2026-09-28T09:52:11.769377+02:00",
  },
  {
    id: 285645,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        '{"memories":[{"id":"f2c44567-c503-48a6-b906-ec9e81ac592a","timestamp":"2026-09-28 9:52AM CEST","title":"Fibonacci Generator Script Workflow","source":"ditto-code","sourceContext":"project fibonacci-generator","preview":"In the fibonacci-generator project, w.py prints 1 and x.py prints 2; y.py and z.py are next. No Git repository is initialized.","match":"both","charLen":354},{"id":"a1c61f27-e35c-4',
      label: "search_memories",
    },
    createdAt: "2026-09-28T09:52:12.661757+02:00",
  },
  {
    id: 285646,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        '{\n  "content": "source=ditto-code; sourceContext=project fibonacci-generator. Completed four scripts sequentially, each executed immediately after writing: w.py prints 1, x.py prints 2, y.py prints 3, z.py prints 5. All runs succeeded; no remaining TODOs. No git repository exists and none was initialized.",\n  "vendorId": "fibonacci-generator-four-scripts-complete-20260928"\n}',
      label: "save_memory",
    },
    createdAt: "2026-09-28T09:52:15.110124+02:00",
  },
  {
    id: 285647,
    jobId: "pi-job",
    eventType: "agent_observation",
    payload: {
      content:
        '{"id":"a314202f-0353-4713-8d2b-65b169dd08ca","recallNotice":"You saved without searching memory first in this session, and existing memories are already close to what you wrote. Read the relatedMemories below: if one already covers this, call update_memory to merge rather than leaving two copies; if one contradicts it, update the stale one. Search before saving next time.","relatedMemories":[{"id"',
      label: "save_memory",
    },
    createdAt: "2026-09-28T09:52:15.951788+02:00",
  },
  {
    id: 285648,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        "Created and ran each script immediately after writing it:\n\n- `fibonacci-generator/w.py` → `1`\n- `fibonacci-generator/x.py` → `2`\n- `fibonacci-generator/y",
      label: "Assistant",
    },
    createdAt: "2026-09-28T09:52:17.761409+02:00",
  },
  {
    id: 285649,
    jobId: "pi-job",
    eventType: "agent_action",
    payload: {
      content:
        ".py` → `3`\n- `fibonacci-generator/z.py` → `5`\n\nAll four ran successfully.",
      label: "Assistant",
    },
    createdAt: "2026-09-28T09:52:18.375543+02:00",
  },
]

export const PI_JOB_OUTPUT =
  'itle\\":\\"Fibonacci Generator Hello Script\\",\\"source\\":\\"ditto-code\\",\\"sourceContext\\":\\"project fibonacci-generator\\",\\"preview\\":\\"The fibonacci-generator workspace contains only ditto.json; Git is unavailable, and the next step is to create and run hello.py.\\",\\"match\\":\\"both\\",\\"charLen\\":242},{\\"id\\":\\"ed35852d-0fe6-4b36-b722-d55b0406d617\\",\\"timestamp\\":\\"2026-09-26 7:42AM CEST\\",\\"title\\":\\"Daily and Weekly Routines\\",\\"source\\":\\"preview_seed\\",\\"preview\\":\\"You wake at 7:00, train Tuesdays and Thursdays, prefer black pour-over coffee, and are migrating a photo archive.\\",\\"charLen\\":178}]}"}],"details":{"tool":"search_memories"},"isError":false,"timestamp":1790581932529},{"role":"assistant","content":[{"type":"toolCall","id":"call_7vWfWVI4LEF0Lm3EREVZCOra","name":"save_memory","arguments":{"content":"source=ditto-code; sourceContext=project fibonacci-generator. Completed four scripts sequentially, each executed immediately after writing: w.py prints 1, x.py prints 2, y.py prints 3, z.py prints 5. All runs succeeded; no remaining TODOs. No git repository exists and none was initialized.","vendorId":"fibonacci-generator-four-scripts-complete-20260928"}}],"api":"openai-completions","provider":"ditto","model":"openai/gpt-6-sol","usage":{"input":3,"output":99,"cacheRead":4905,"cacheWrite":378,"reasoning":0,"totalTokens":5385,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"toolUse","timestamp":1790581932531,"responseId":"gen-1790581932-XxOeqpbWgVQNd765B3U7","rawStopReason":"tool_calls"},{"role":"toolResult","toolCallId":"call_7vWfWVI4LEF0Lm3EREVZCOra","toolName":"save_memory","content":[{"type":"text","text":"{\\"id\\":\\"a314202f-0353-4713-8d2b-65b169dd08ca\\",\\"recallNotice\\":\\"You saved without searching memory first in this session, and existing memories are already close to what you wrote. Read the relatedMemories below: if one already covers this, call update_memory to merge rather than leaving two copies; if one contradicts it, update the stale one. Search before saving next time.\\",\\"relatedMemories\\":[{\\"id\\":\\"f2c44567-c503-48a6-b906-ec9e81ac592a\\",\\"timestamp\\":\\"2026-09-28 9:52AM CEST\\",\\"title\\":\\"Fibonacci Generator Script Workflow\\",\\"source\\":\\"ditto-code\\",\\"sourceContext\\":\\"project fibonacci-generator\\",\\"preview\\":\\"In the fibonacci-generator project, w.py prints 1 and x.py prints 2; y.py and z.py are next. No Git repository is initialized.\\",\\"match\\":\\"both\\",\\"charLen\\":354},{\\"id\\":\\"a1c61f27-e35c-465f-95d4-f2fcb8b7e99a\\",\\"timestamp\\":\\"2026-09-28 9:49AM CEST\\",\\"title\\":\\"Fibonacci Generator Hello Script\\",\\"source\\":\\"ditto-code\\",\\"sourceContext\\":\\"project fibonacci-generator\\",\\"preview\\":\\"The fibonacci-generator workspace contains only ditto.json; Git is unavailable, and the next step is to create and run hello.py.\\",\\"match\\":\\"both\\",\\"charLen\\":242},{\\"id\\":\\"ed35852d-0fe6-4b36-b722-d55b0406d617\\",\\"timestamp\\":\\"2026-09-26 7:42AM CEST\\",\\"title\\":\\"Daily and Weekly Routines\\",\\"source\\":\\"preview_seed\\",\\"preview\\":\\"You wake at 7:00, train Tuesdays and Thursdays, prefer black pour-over coffee, and are migrating a photo archive.\\",\\"charLen\\":178}],\\"revision\\":1,\\"status\\":\\"saved\\"}"}],"details":{"tool":"save_memory"},"isError":false,"timestamp":1790581935820},{"role":"assistant","content":[{"type":"text","text":"Created and ran each script immediately after writing it:\\n\\n- `fibonacci-generator/w.py` → `1`\\n- `fibonacci-generator/x.py` → `2`\\n- `fibonacci-generator/y.py` → `3`\\n- `fibonacci-generator/z.py` → `5`\\n\\nAll four ran successfully."}],"api":"openai-completions","provider":"ditto","model":"openai/gpt-6-sol","usage":{"input":3,"output":67,"cacheRead":5283,"cacheWrite":509,"reasoning":0,"totalTokens":5862,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"stop","timestamp":1790581935821,"responseId":"gen-1790581935-W6ePxZpzh4u4Lf00gwGD","rawStopReason":"stop"}],"willRetry":false}\n{"type":"agent_settled"}'
