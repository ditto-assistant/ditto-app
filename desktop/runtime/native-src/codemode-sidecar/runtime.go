package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dlclark/regexp2"
	"github.com/dop251/goja"
	"github.com/google/uuid"
)

const (
	maxScriptBytes          = 256 << 10
	maxCallStackSize        = 2000
	maxScriptNesting        = 1000
	maxStringLength         = 16 << 20
	maxArrayElements        = 1 << 20
	maxArrayBufferLength    = 64 << 20
	maxBigIntBits           = 1 << 20
	defaultExecutionTime    = 5 * time.Second
	defaultWallClockTime    = 30 * time.Second
	defaultMaxToolCalls     = 8
	defaultMaxConsoleBytes  = 16 << 10
	defaultResultChars      = 4000
	defaultLargeResultBytes = 4000
	defaultMaxHeapGrowth    = int64(256 << 20)
	interruptGrace          = 250 * time.Millisecond
	heapSampleEvery         = 10 * time.Millisecond
)

var dangerousGlobals = []string{
	"require",
	"process",
	"fetch",
	"XMLHttpRequest",
	"setTimeout",
	"setInterval",
	"setImmediate",
	"WebAssembly",
	"Worker",
}

var vmLimits = goja.Limits{
	MaxStringLength:      maxStringLength,
	MaxArrayElements:     maxArrayElements,
	MaxArrayBufferLength: maxArrayBufferLength,
	MaxBigIntBits:        maxBigIntBits,
	MaxNestingDepth:      maxScriptNesting,
}

func init() {
	regexp2.DefaultMatchTimeout = defaultExecutionTime + 5*time.Second
}

var (
	errExecutionTimeout = errors.New("script execution time limit exceeded")
	errWallTimeout      = errors.New("code execution wall-clock timeout exceeded")
	errMemoryLimit      = errors.New("script memory limit exceeded")
	errCancelled        = errors.New("code execution cancelled")
)

// ToolCaller dispatches `mcp.<tool>(args)` callbacks over stdio JSON-RPC to the Desktop host.
type ToolCaller func(ctx context.Context, tool string, args map[string]any) (any, error)

// ApprovalPauseError indicates a host tool (such as web search) requires explicit user approval.
type ApprovalPauseError struct {
	Query   string
	Message string
}

func (e *ApprovalPauseError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return "approval required"
}

// RunOptions configures one `run_code` invocation.
type RunOptions struct {
	Code             string
	Tools            []string
	MaxToolCalls     int
	ExecutionTime    time.Duration
	WallClockTime    time.Duration
	ResultChars      int
	LargeResultBytes int
	MaxHeapGrowth    int64
	Workspace        *VFSWorkspace
	CallTool         ToolCaller
}

// RunResult is returned to the Desktop host after JS execution finishes.
type RunResult struct {
	Return        any        `json:"return,omitempty"`
	Console       string     `json:"console,omitempty"`
	Err           string     `json:"error,omitempty"`
	ToolCalls     int        `json:"tool_calls"`
	Truncated     bool       `json:"truncated,omitempty"`
	Paused        bool       `json:"paused,omitempty"`
	ApprovalQuery string     `json:"approval_query,omitempty"`
	Files         []FileInfo `json:"files,omitempty"`
	DurationMs    int64      `json:"duration_ms"`
}

type cappedConsole struct {
	mu        sync.Mutex
	buf       strings.Builder
	limit     int
	truncated bool
}

func (c *cappedConsole) writeLine(prefix string, parts []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	line := strings.Join(parts, " ")
	if prefix != "" {
		line = prefix + " " + line
	}
	if c.buf.Len() > 0 {
		line = "\n" + line
	}
	if c.buf.Len()+len(line) > c.limit {
		remaining := c.limit - c.buf.Len()
		if remaining > 0 {
			c.buf.WriteString(line[:remaining])
		}
		c.truncated = true
		return
	}
	c.buf.WriteString(line)
}

func (c *cappedConsole) String() (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.buf.String(), c.truncated
}

func formatJSValue(v goja.Value) string {
	if v == nil || goja.IsUndefined(v) {
		return "undefined"
	}
	if goja.IsNull(v) {
		return "null"
	}
	exp := v.Export()
	switch val := exp.(type) {
	case string:
		return val
	default:
		b, err := json.Marshal(val)
		if err != nil {
			return v.String()
		}
		return string(b)
	}
}

func readHeapAlloc() uint64 {
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	return ms.HeapAlloc
}

// RunCode executes untrusted JS in an isolated pure-Go goja VM with strict
// memory, recursion, instruction, and wall-clock limits, zero host FS/network/timers,
// and an in-memory VFS + host-only `mcp.*` callback bridge.
func RunCode(ctx context.Context, opts RunOptions) RunResult {
	started := time.Now()
	if len(opts.Code) > maxScriptBytes {
		return RunResult{
			Err:        fmt.Sprintf("script exceeds %d-byte limit", maxScriptBytes),
			DurationMs: time.Since(started).Milliseconds(),
		}
	}
	if opts.MaxToolCalls <= 0 {
		opts.MaxToolCalls = defaultMaxToolCalls
	}
	if opts.ExecutionTime <= 0 {
		opts.ExecutionTime = defaultExecutionTime
	}
	if opts.WallClockTime <= 0 {
		opts.WallClockTime = defaultWallClockTime
	}
	if opts.ResultChars <= 0 {
		opts.ResultChars = defaultResultChars
	}
	if opts.LargeResultBytes <= 0 {
		opts.LargeResultBytes = defaultLargeResultBytes
	}
	if opts.MaxHeapGrowth <= 0 {
		opts.MaxHeapGrowth = defaultMaxHeapGrowth
	}
	if opts.Workspace == nil {
		opts.Workspace = NewVFSWorkspace(defaultMaxWorkspaceBytes, defaultMaxWorkspaceFiles)
	}

	runCtx, cancelRun := context.WithTimeout(ctx, opts.WallClockTime)
	defer cancelRun()

	type runOutcome struct {
		res         RunResult
		interrupted bool
	}

	var (
		runningVM   atomic.Pointer[goja.Runtime]
		inHostCall  atomic.Bool
		toolCalls   atomic.Int32
		pausedQuery atomic.Pointer[string]
		consoleOut  = &cappedConsole{limit: defaultMaxConsoleBytes}
		resCh       = make(chan runOutcome, 1)
	)

	go func() {
		defer func() {
			if r := recover(); r != nil {
				resCh <- runOutcome{
					res: RunResult{
						Err:        fmt.Sprintf("code execution panic: %v", r),
						ToolCalls:  int(toolCalls.Load()),
						DurationMs: time.Since(started).Milliseconds(),
					},
				}
			}
		}()

		vm := goja.New()
		vm.SetMaxCallStackSize(maxCallStackSize)
		vm.SetLimits(vmLimits)
		vm.SetFieldNameMapper(goja.TagFieldNameMapper("json", true))
		for _, g := range dangerousGlobals {
			_ = vm.GlobalObject().Delete(g)
		}

		// Safe UUID helper only (no Web Crypto or host authority).
		cryptoObj := vm.NewObject()
		_ = cryptoObj.Set("randomUUID", func() (string, error) {
			id, err := uuid.NewRandom()
			return id.String(), err
		})
		_ = vm.Set("crypto", cryptoObj)

		// Bounded console capture.
		consoleObj := vm.NewObject()
		makeLogger := func(prefix string) func(goja.FunctionCall) goja.Value {
			return func(call goja.FunctionCall) goja.Value {
				parts := make([]string, 0, len(call.Arguments))
				for _, arg := range call.Arguments {
					parts = append(parts, formatJSValue(arg))
				}
				consoleOut.writeLine(prefix, parts)
				return goja.Undefined()
			}
		}
		_ = consoleObj.Set("log", makeLogger(""))
		_ = consoleObj.Set("info", makeLogger(""))
		_ = consoleObj.Set("warn", makeLogger("[warn]"))
		_ = consoleObj.Set("error", makeLogger("[error]"))
		_ = vm.Set("console", consoleObj)

		// Pure-Go virtual bash over the ephemeral in-memory VFS.
		_ = vm.Set("bash", func(call goja.FunctionCall) goja.Value {
			if len(call.Arguments) == 0 {
				panic(vm.NewTypeError("bash(script, opts?) requires a script string"))
			}
			script := call.Arguments[0].String()
			var stdin []byte
			timeout := defaultBashTimeout
			if len(call.Arguments) > 1 && !goja.IsUndefined(call.Arguments[1]) && !goja.IsNull(call.Arguments[1]) {
				optObj := call.Arguments[1].ToObject(vm)
				if inVal := optObj.Get("stdin"); inVal != nil && !goja.IsUndefined(inVal) && !goja.IsNull(inVal) {
					stdin = []byte(inVal.String())
				}
				if msVal := optObj.Get("timeoutMs"); msVal != nil && !goja.IsUndefined(msVal) && !goja.IsNull(msVal) {
					ms := msVal.ToInteger()
					if ms > 0 {
						timeout = time.Duration(ms) * time.Millisecond
					}
				}
			}
			inHostCall.Store(true)
			res, err := opts.Workspace.RunBash(runCtx, script, stdin, timeout)
			inHostCall.Store(false)
			if err != nil {
				panic(vm.NewGoError(err))
			}
			return vm.ToValue(res)
		})

		// Direct VFS helpers (purely in-memory; never touches host OS).
		vfsObj := vm.NewObject()
		_ = vfsObj.Set("readFile", func(call goja.FunctionCall) goja.Value {
			if len(call.Arguments) == 0 {
				panic(vm.NewTypeError("vfs.readFile(path, opts?) requires a path"))
			}
			p := call.Arguments[0].String()
			offset := 0
			limit := defaultResultChars
			if len(call.Arguments) > 1 && !goja.IsUndefined(call.Arguments[1]) && !goja.IsNull(call.Arguments[1]) {
				optObj := call.Arguments[1].ToObject(vm)
				if v := optObj.Get("offset"); v != nil && !goja.IsUndefined(v) && !goja.IsNull(v) {
					offset = int(v.ToInteger())
				}
				if v := optObj.Get("limit"); v != nil && !goja.IsUndefined(v) && !goja.IsNull(v) {
					limit = int(v.ToInteger())
				}
			}
			content, total, truncated, err := opts.Workspace.ReadFile(p, offset, limit)
			if err != nil {
				panic(vm.NewGoError(err))
			}
			return vm.ToValue(map[string]any{
				"path":      p,
				"content":   content,
				"bytes":     total,
				"truncated": truncated,
			})
		})
		_ = vfsObj.Set("writeFile", func(call goja.FunctionCall) goja.Value {
			if len(call.Arguments) < 2 {
				panic(vm.NewTypeError("vfs.writeFile(path, content) requires path and content"))
			}
			info, err := opts.Workspace.WriteFile(call.Arguments[0].String(), []byte(call.Arguments[1].String()))
			if err != nil {
				panic(vm.NewGoError(err))
			}
			return vm.ToValue(info)
		})
		_ = vfsObj.Set("listFiles", func(call goja.FunctionCall) goja.Value {
			dir := "/"
			if len(call.Arguments) > 0 && !goja.IsUndefined(call.Arguments[0]) && !goja.IsNull(call.Arguments[0]) {
				dir = call.Arguments[0].String()
			}
			files, err := opts.Workspace.ListFiles(dir)
			if err != nil {
				panic(vm.NewGoError(err))
			}
			return vm.ToValue(files)
		})
		_ = vm.Set("vfs", vfsObj)

		// Host tool proxy: `mcp.<toolName>(args)` routes ONLY to Desktop host tools.
		invokeTool := func(toolName string) func(goja.FunctionCall) goja.Value {
			return func(call goja.FunctionCall) goja.Value {
				if opts.CallTool == nil {
					panic(vm.NewGoError(fmt.Errorf("host tool %q is unavailable", toolName)))
				}
				n := int(toolCalls.Add(1))
				if n > opts.MaxToolCalls {
					panic(vm.NewGoError(fmt.Errorf("tool call budget exceeded (%d calls max per program)", opts.MaxToolCalls)))
				}
				args := map[string]any{}
				if len(call.Arguments) > 0 && !goja.IsUndefined(call.Arguments[0]) && !goja.IsNull(call.Arguments[0]) {
					exported := call.Arguments[0].Export()
					if m, ok := exported.(map[string]any); ok {
						args = m
					}
				}
				inHostCall.Store(true)
				out, err := opts.CallTool(runCtx, toolName, args)
				inHostCall.Store(false)
				if err != nil {
					var pauseErr *ApprovalPauseError
					if errors.As(err, &pauseErr) {
						q := pauseErr.Query
						pausedQuery.Store(&q)
						vm.Interrupt(pauseErr)
						return goja.Undefined()
					}
					panic(vm.NewGoError(err))
				}

				// Mirror large tool outputs to `/results` in the in-memory VFS.
				encoded, marshalErr := json.Marshal(out)
				if marshalErr == nil && len(encoded) > opts.LargeResultBytes {
					info, writeErr := opts.Workspace.WriteResult(toolName, encoded, ".json")
					if writeErr == nil {
						previewLen := min(600, len(encoded))
						return vm.ToValue(map[string]any{
							"_mirrored": true,
							"path":      info.Path,
							"bytes":     info.Bytes,
							"preview":   string(encoded[:previewLen]),
							"hint":      fmt.Sprintf("Large result saved to %s (%d bytes). Inspect with bash('jq ... %s') or vfs.readFile('%s').", info.Path, info.Bytes, info.Path, info.Path),
						})
					}
				}
				return vm.ToValue(out)
			}
		}

		mcpTarget := vm.NewObject()
		for _, toolName := range opts.Tools {
			name := strings.TrimSpace(toolName)
			if name == "" {
				continue
			}
			_ = mcpTarget.Set(name, invokeTool(name))
		}
		mcpProxy := vm.NewProxy(mcpTarget, &goja.ProxyTrapConfig{
			Get: func(target *goja.Object, property string, receiver goja.Value) goja.Value {
				if existing := target.Get(property); existing != nil && !goja.IsUndefined(existing) {
					return existing
				}
				if strings.HasPrefix(property, "_") || property == "then" || property == "toJSON" {
					return goja.Undefined()
				}
				return vm.ToValue(invokeTool(property))
			},
		})
		_ = vm.Set("mcp", mcpProxy)

		runningVM.Store(vm)
		if runCtx.Err() != nil {
			resCh <- runOutcome{
				res: RunResult{
					Err:        errCancelled.Error(),
					ToolCalls:  int(toolCalls.Load()),
					DurationMs: time.Since(started).Milliseconds(),
				},
				interrupted: true,
			}
			return
		}

		val, err := vm.RunString("(async function(){\n" + opts.Code + "\n})()")
		if err == nil {
			val, err = settlePromise(val)
		}

		consoleStr, consoleTrunc := consoleOut.String()
		files, _ := opts.Workspace.ListFiles("/results")
		res := RunResult{
			Console:    consoleStr,
			Truncated:  consoleTrunc,
			ToolCalls:  int(toolCalls.Load()),
			Files:      files,
			DurationMs: time.Since(started).Milliseconds(),
		}

		if pq := pausedQuery.Load(); pq != nil {
			res.Paused = true
			res.ApprovalQuery = *pq
			res.Err = ""
			resCh <- runOutcome{res: res}
			return
		}

		if err != nil {
			var intErr *goja.InterruptedError
			wasInterrupted := errors.As(err, &intErr) ||
				errors.Is(err, context.Canceled) ||
				errors.Is(err, context.DeadlineExceeded)
			res.Err = err.Error()
			resCh <- runOutcome{res: res, interrupted: wasInterrupted}
			return
		}

		if val != nil && !goja.IsUndefined(val) {
			exported := val.Export()
			encoded, marshalErr := json.Marshal(exported)
			if marshalErr != nil {
				res.Err = fmt.Sprintf("return value is not JSON-serializable: %v", marshalErr)
			} else if len(encoded) > opts.ResultChars {
				info, writeErr := opts.Workspace.WriteResult("return", encoded, ".json")
				if writeErr == nil {
					files, _ = opts.Workspace.ListFiles("/results")
					res.Files = files
					res.Return = map[string]any{
						"_mirrored": true,
						"path":      info.Path,
						"bytes":     info.Bytes,
						"preview":   string(encoded[:min(opts.ResultChars, len(encoded))]),
					}
					res.Truncated = true
				} else {
					res.Return = string(encoded[:opts.ResultChars])
					res.Truncated = true
				}
			} else {
				res.Return = exported
			}
		}
		resCh <- runOutcome{res: res}
	}()

	// Execution-time & heap growth watchdog (counts script JS time outside host tool calls).
	tick := time.NewTicker(heapSampleEvery)
	defer tick.Stop()
	var (
		scriptElapsed time.Duration
		lastTick      = time.Now()
		baselineHeap  = readHeapAlloc()
		interrupted   error
	)

wait:
	for {
		select {
		case outcome := <-resCh:
			return outcome.res
		case <-runCtx.Done():
			if ctx.Err() != nil {
				interrupted = errCancelled
			} else {
				interrupted = errWallTimeout
			}
			break wait
		case now := <-tick.C:
			dt := now.Sub(lastTick)
			lastTick = now
			if !inHostCall.Load() {
				scriptElapsed += dt
				if scriptElapsed >= opts.ExecutionTime {
					interrupted = errExecutionTimeout
					break wait
				}
				curHeap := readHeapAlloc()
				if curHeap > baselineHeap && int64(curHeap-baselineHeap) > opts.MaxHeapGrowth {
					interrupted = errMemoryLimit
					break wait
				}
			}
		}
	}

	// If the script already produced a completed result right as the watchdog fired,
	// return it unchanged instead of interrupting or overwriting it.
	select {
	case outcome := <-resCh:
		if !outcome.interrupted || outcome.res.Paused {
			return outcome.res
		}
		outcome.res.Err = interrupted.Error()
		outcome.res.Return = nil
		outcome.res.DurationMs = time.Since(started).Milliseconds()
		return outcome.res
	default:
	}

	cancelRun()
	if vm := runningVM.Load(); vm != nil {
		vm.Interrupt(interrupted)
	}

	grace := time.NewTimer(interruptGrace)
	defer grace.Stop()
	select {
	case outcome := <-resCh:
		if !outcome.interrupted || outcome.res.Paused {
			return outcome.res
		}
		outcome.res.Err = interrupted.Error()
		outcome.res.Return = nil
		outcome.res.DurationMs = time.Since(started).Milliseconds()
		return outcome.res
	case <-grace.C:
		return RunResult{
			Err:        interrupted.Error(),
			ToolCalls:  int(toolCalls.Load()),
			DurationMs: time.Since(started).Milliseconds(),
		}
	}
}

func settlePromise(val goja.Value) (goja.Value, error) {
	if val == nil || goja.IsUndefined(val) || goja.IsNull(val) {
		return val, nil
	}
	p, ok := val.Export().(*goja.Promise)
	if !ok {
		return val, nil
	}
	switch p.State() {
	case goja.PromiseStateFulfilled:
		return p.Result(), nil
	case goja.PromiseStateRejected:
		rej := p.Result()
		if rej == nil || goja.IsUndefined(rej) || goja.IsNull(rej) {
			return nil, errors.New("script promise rejected")
		}
		return nil, errors.New(rej.String())
	default:
		return nil, errors.New("script returned an unsettled promise")
	}
}
