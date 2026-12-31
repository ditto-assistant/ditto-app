package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"
)

func TestRunCodeStripsDangerousGlobalsAndNoHostAccess(t *testing.T) {
	res := RunCode(context.Background(), RunOptions{
		Code: `
			return {
				require: typeof require,
				process: typeof process,
				fetch: typeof fetch,
				XMLHttpRequest: typeof XMLHttpRequest,
				setTimeout: typeof setTimeout,
				setInterval: typeof setInterval,
				WebAssembly: typeof WebAssembly,
				Worker: typeof Worker,
				uuidLen: crypto.randomUUID().length
			};
		`,
	})
	if res.Err != "" {
		t.Fatalf("unexpected error: %s", res.Err)
	}
	m, ok := res.Return.(map[string]any)
	if !ok {
		t.Fatalf("expected object return, got %T", res.Return)
	}
	for _, name := range []string{"require", "process", "fetch", "XMLHttpRequest", "setTimeout", "setInterval", "WebAssembly", "Worker"} {
		if m[name] != "undefined" {
			t.Fatalf("global %s must be undefined, got %v", name, m[name])
		}
	}
	if m["uuidLen"] != int64(36) {
		t.Fatalf("expected uuid length 36, got %v (%T)", m["uuidLen"], m["uuidLen"])
	}
}

func TestRunCodeExecutionTimeoutAndRecursionLimit(t *testing.T) {
	res := RunCode(context.Background(), RunOptions{
		Code:          `while (true) {}`,
		ExecutionTime: 120 * time.Millisecond,
		WallClockTime: 2 * time.Second,
	})
	if res.Err == "" || !strings.Contains(res.Err, "time limit") {
		t.Fatalf("expected execution time limit error, got %+v", res)
	}

	rec := RunCode(context.Background(), RunOptions{
		Code: `function f(n) { return f(n + 1); } return f(0);`,
	})
	if rec.Err == "" {
		t.Fatalf("expected stack overflow error, got nil")
	}
}

func TestRunCodeVFSIsolationAndVirtualBash(t *testing.T) {
	ws := NewVFSWorkspace(4<<20, 64)
	largePayload := map[string]any{
		"items": make([]map[string]any, 0, 100),
	}
	items := make([]map[string]any, 0, 100)
	for i := 0; i < 100; i++ {
		items = append(items, map[string]any{
			"id":    i,
			"title": "Synthetic sovereign memory entry",
			"note":  strings.Repeat("alpha ", 12),
		})
	}
	largePayload["items"] = items

	res := RunCode(context.Background(), RunOptions{
		Workspace:        ws,
		LargeResultBytes: 1000,
		Tools:            []string{"search_vault_memories"},
		CallTool: func(_ context.Context, tool string, args map[string]any) (any, error) {
			if tool != "search_vault_memories" {
				return nil, fmt.Errorf("unexpected tool %s", tool)
			}
			return largePayload, nil
		},
		Code: `
			const found = await mcp.search_vault_memories({ query: "alpha" });
			if (!found._mirrored || !found.path.startsWith("/results/")) {
				throw new Error("expected mirrored /results file");
			}
			const out = bash("grep -o 'Synthetic' " + found.path + " | wc -l");
			const hostCheck = bash("ls /Users 2>&1 || true");
			return {
				path: found.path,
				matches: out.stdout.trim(),
				hostVisible: hostCheck.stdout.includes("peyton")
			};
		`,
	})
	if res.Err != "" {
		t.Fatalf("unexpected error: %s", res.Err)
	}
	m := res.Return.(map[string]any)
	if m["matches"] != "100" {
		t.Fatalf("expected 100 matches via virtual bash, got %v", m["matches"])
	}
	if m["hostVisible"] != false {
		t.Fatalf("host filesystem must never be visible inside in-memory VFS")
	}
}

func TestRunCodeToolCallBudgetAndApprovalPause(t *testing.T) {
	budgetRes := RunCode(context.Background(), RunOptions{
		MaxToolCalls: 2,
		CallTool: func(_ context.Context, _ string, _ map[string]any) (any, error) {
			return map[string]any{"ok": true}, nil
		},
		Code: `
			mcp.calculator({ expr: "1+1" });
			mcp.calculator({ expr: "2+2" });
			mcp.calculator({ expr: "3+3" });
			return "unreachable";
		`,
	})
	if budgetRes.Err == "" || !strings.Contains(budgetRes.Err, "budget exceeded") {
		t.Fatalf("expected tool budget error, got %+v", budgetRes)
	}

	pauseRes := RunCode(context.Background(), RunOptions{
		CallTool: func(_ context.Context, tool string, args map[string]any) (any, error) {
			if tool == "search_web" {
				return nil, &ApprovalPauseError{Query: args["query"].(string), Message: "web search requires approval"}
			}
			return nil, nil
		},
		Code: `
			const r = await mcp.search_web({ query: "austin weather" });
			return r;
		`,
	})
	if !pauseRes.Paused || pauseRes.ApprovalQuery != "austin weather" {
		t.Fatalf("expected approval pause for 'austin weather', got %+v", pauseRes)
	}
}

func TestProtocolRoundTripWithHostToolCallback(t *testing.T) {
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()

	srv := NewServer(outW)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	serveErr := make(chan error, 1)
	go func() {
		serveErr <- srv.Serve(ctx, inR)
	}()

	writeMsg := func(v any) {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := inW.Write(append(b, '\n')); err != nil {
			t.Fatal(err)
		}
	}

	dec := json.NewDecoder(outR)

	// 1. Ping
	writeMsg(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "ping"})
	var pingResp RPCMessage
	if err := dec.Decode(&pingResp); err != nil {
		t.Fatal(err)
	}
	if pingResp.Error != nil {
		t.Fatalf("ping error: %+v", pingResp.Error)
	}

	// 2. run_code with host_tool_call callback
	writeMsg(map[string]any{
		"jsonrpc": "2.0",
		"id":      2,
		"method":  "run_code",
		"params": map[string]any{
			"run_id": "run-1",
			"code":   `const t = await mcp.current_time({}); return "now:" + t.iso;`,
			"tools":  []string{"current_time"},
		},
	})

	// Expect callback from sidecar
	var cbReq RPCMessage
	if err := dec.Decode(&cbReq); err != nil {
		t.Fatal(err)
	}
	if cbReq.Method != "host_tool_call" {
		t.Fatalf("expected host_tool_call, got %s", cbReq.Method)
	}
	var cbParams hostToolCallParams
	if err := json.Unmarshal(cbReq.Params, &cbParams); err != nil {
		t.Fatal(err)
	}
	if cbParams.Tool != "current_time" {
		t.Fatalf("expected current_time tool, got %s", cbParams.Tool)
	}

	// Send callback response back to sidecar
	writeMsg(map[string]any{
		"jsonrpc": "2.0",
		"id":      json.RawMessage(cbReq.ID),
		"result": map[string]any{
			"result": map[string]any{"iso": "2026-12-30T17:00:00Z"},
		},
	})

	// Expect final run_code result
	var runResp RPCMessage
	if err := dec.Decode(&runResp); err != nil {
		t.Fatal(err)
	}
	if runResp.Error != nil {
		t.Fatalf("run_code error: %+v", runResp.Error)
	}
	var buf bytes.Buffer
	_ = json.NewEncoder(&buf).Encode(runResp.Result)
	if !strings.Contains(buf.String(), "now:2026-12-30T17:00:00Z") {
		t.Fatalf("unexpected run_code result: %s", buf.String())
	}

	// 3. Shutdown cleanly
	writeMsg(map[string]any{"jsonrpc": "2.0", "id": 3, "method": "shutdown"})
	var shutdownResp RPCMessage
	if err := dec.Decode(&shutdownResp); err != nil {
		t.Fatal(err)
	}
	_ = inW.Close()
	if err := <-serveErr; err != nil {
		t.Fatalf("serve returned error: %v", err)
	}
}

func TestCleanVirtualPathAllowsDoubleDotFilenamesAndRejectsRoot(t *testing.T) {
	ws := NewVFSWorkspace(1<<20, 16)
	info, err := ws.WriteFile("/results/v1..2.txt", []byte("release notes"))
	if err != nil {
		t.Fatalf("expected filename containing '..' to succeed, got %v", err)
	}
	if info.Path != "/results/v1..2.txt" {
		t.Fatalf("unexpected path %q", info.Path)
	}
	content, _, _, err := ws.ReadFile("/results/v1..2.txt", 0, 100)
	if err != nil || content != "release notes" {
		t.Fatalf("unexpected read result: content=%q err=%v", content, err)
	}
	if _, err := ws.WriteFile("/", []byte("nope")); err == nil {
		t.Fatalf("expected root path '/' to be rejected")
	}
}

func TestServeRejectsMalformedVfsListAndExitsOnCanceledFullQueue(t *testing.T) {
	// 1. Malformed vfs_list params returns -32602 JSON-RPC error.
	var out bytes.Buffer
	srv := NewServer(&out)
	in := strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"vfs_list","params":"bad"}` + "\n")
	if err := srv.Serve(context.Background(), in); err != nil {
		t.Fatalf("serve failed: %v", err)
	}
	var resp RPCMessage
	if err := json.Unmarshal(bytes.TrimSpace(out.Bytes()), &resp); err != nil {
		t.Fatalf("decode error: %v", err)
	}
	if resp.Error == nil || resp.Error.Code != -32602 {
		t.Fatalf("expected -32602 error for malformed vfs_list params, got %+v", resp.Error)
	}

	// 2. Canceled Serve with full request queue exits promptly without deadlocking.
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	srv2 := NewServer(io.Discard)
	var frames strings.Builder
	// Block the single worker goroutine with a run_code waiting on a host_tool_call,
	// then enqueue >16 more frames so reqCh fills up completely.
	frames.WriteString(`{"jsonrpc":"2.0","id":1,"method":"run_code","params":{"run_id":"r1","code":"return await mcp.slow({});","tools":["slow"]}}` + "\n")
	for i := 2; i <= 40; i++ {
		frames.WriteString(fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"method":"ping"}`+"\n", i))
	}
	done := make(chan error, 1)
	go func() {
		done <- srv2.Serve(ctx, strings.NewReader(frames.String()))
	}()

	time.Sleep(30 * time.Millisecond)
	cancel()

	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("unexpected error on canceled Serve: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("Serve deadlocked when canceled with a full request queue")
	}
}

func TestRunCodePreservesCompletedResultAtWatchdogBoundary(t *testing.T) {
	// A script that completes right as the execution-time watchdog fires (because a host tool
	// call paused execution past ExecutionTime and then returned a clean value) must preserve
	// its completed RunResult instead of overwriting it with a timeout error.
	res := RunCode(context.Background(), RunOptions{
		Code:          `const x = await mcp.quick({}); return "done:" + x.val;`,
		Tools:         []string{"quick"},
		ExecutionTime: 15 * time.Millisecond,
		WallClockTime: 2 * time.Second,
		CallTool: func(_ context.Context, _ string, _ map[string]any) (any, error) {
			time.Sleep(25 * time.Millisecond)
			return map[string]any{"val": 42}, nil
		},
	})
	if res.Err != "" {
		t.Fatalf("expected clean completion after host call, got error: %+v", res)
	}
	if res.Return != "done:42" {
		t.Fatalf("expected Return=%q, got %#v", "done:42", res.Return)
	}

	// Also stress tiny ExecutionTime where synchronous completion races with watchdog expiry:
	// every outcome must be either a clean "ok" or a genuine interruption error, never a
	// completed Return clobbered with an error.
	for i := 0; i < 20; i++ {
		r := RunCode(context.Background(), RunOptions{
			Code:          `return "ok";`,
			ExecutionTime: 1 * time.Millisecond,
			WallClockTime: 1 * time.Second,
		})
		if r.Err == "" && r.Return != "ok" {
			t.Fatalf("iteration %d: unexpected result %+v", i, r)
		}
		if r.Err != "" && r.Return != nil {
			t.Fatalf("iteration %d: completed Return was overwritten with Err: %+v", i, r)
		}
	}

	// Genuinely stuck code still fails with execution time limit error.
	stuck := RunCode(context.Background(), RunOptions{
		Code:          `while (true) {}`,
		ExecutionTime: 25 * time.Millisecond,
		WallClockTime: 1 * time.Second,
	})
	if stuck.Err == "" || !strings.Contains(stuck.Err, "time limit") {
		t.Fatalf("expected execution time limit error for stuck loop, got %+v", stuck)
	}
}
