package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const sidecarVersion = "1.0.0"

// RPCMessage represents either a JSON-RPC request or response over newline-delimited stdio.
type RPCMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *RPCError       `json:"error,omitempty"`
}

type RPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

type runCodeParams struct {
	RunID            string   `json:"run_id"`
	Code             string   `json:"code"`
	Tools            []string `json:"tools"`
	MaxToolCalls     int      `json:"max_tool_calls"`
	ExecutionTimeMs  int      `json:"execution_time_ms"`
	WallClockMs      int      `json:"wall_clock_ms"`
	ResultChars      int      `json:"result_chars"`
	LargeResultBytes int      `json:"large_result_bytes"`
	ResetVFS         bool     `json:"reset_vfs"`
}

type vfsReadParams struct {
	Path   string `json:"path"`
	Offset int    `json:"offset"`
	Limit  int    `json:"limit"`
}

type vfsWriteParams struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type vfsListParams struct {
	Dir string `json:"dir"`
}

type hostToolCallParams struct {
	RunID string         `json:"run_id"`
	Tool  string         `json:"tool"`
	Args  map[string]any `json:"args"`
}

type hostToolResponse struct {
	Result        any    `json:"result"`
	Error         string `json:"error,omitempty"`
	ApprovalQuery string `json:"approval_query,omitempty"`
}

// Server serves newline-delimited JSON-RPC requests over r/w and dispatches
// synchronous `host_tool_call` callbacks back to the Desktop host.
type Server struct {
	workspace *VFSWorkspace
	w         io.Writer
	writeMu   sync.Mutex

	pendingMu sync.Mutex
	pending   map[string]chan RPCMessage
	cbSeq     atomic.Int64
}

func NewServer(w io.Writer) *Server {
	return &Server{
		workspace: NewVFSWorkspace(defaultMaxWorkspaceBytes, defaultMaxWorkspaceFiles),
		w:         w,
		pending:   make(map[string]chan RPCMessage),
	}
}

func (s *Server) send(msg RPCMessage) error {
	msg.JSONRPC = "2.0"
	line, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	line = append(line, '\n')
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_, err = s.w.Write(line)
	return err
}

func (s *Server) sendResult(id json.RawMessage, result any) error {
	return s.send(RPCMessage{ID: id, Result: result})
}

func (s *Server) sendError(id json.RawMessage, code int, message string) error {
	return s.send(RPCMessage{
		ID:    id,
		Error: &RPCError{Code: code, Message: message},
	})
}

func (s *Server) callHostTool(ctx context.Context, runID, tool string, args map[string]any) (any, error) {
	idStr := fmt.Sprintf("cb_%d", s.cbSeq.Add(1))
	idRaw, _ := json.Marshal(idStr)
	ch := make(chan RPCMessage, 1)

	s.pendingMu.Lock()
	s.pending[idStr] = ch
	s.pendingMu.Unlock()

	defer func() {
		s.pendingMu.Lock()
		delete(s.pending, idStr)
		s.pendingMu.Unlock()
	}()

	paramsBytes, err := json.Marshal(hostToolCallParams{
		RunID: runID,
		Tool:  tool,
		Args:  args,
	})
	if err != nil {
		return nil, err
	}

	if err := s.send(RPCMessage{
		ID:     idRaw,
		Method: "host_tool_call",
		Params: paramsBytes,
	}); err != nil {
		return nil, err
	}

	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case resp, ok := <-ch:
		if !ok {
			return nil, errors.New("host connection closed during tool call")
		}
		if resp.Error != nil {
			return nil, errors.New(resp.Error.Message)
		}
		rawBytes, err := json.Marshal(resp.Result)
		if err != nil {
			return nil, err
		}
		var parsed hostToolResponse
		if err := json.Unmarshal(rawBytes, &parsed); err != nil {
			return resp.Result, nil
		}
		if parsed.ApprovalQuery != "" {
			return nil, &ApprovalPauseError{
				Query:   parsed.ApprovalQuery,
				Message: parsed.Error,
			}
		}
		if parsed.Error != "" {
			return nil, errors.New(parsed.Error)
		}
		return parsed.Result, nil
	}
}

func (s *Server) handleRequest(ctx context.Context, req RPCMessage) bool {
	switch req.Method {
	case "ping":
		_ = s.sendResult(req.ID, map[string]any{
			"ok":      true,
			"version": sidecarVersion,
			"sandbox": "pure-go-goja-vfs",
		})
	case "vfs_reset":
		s.workspace.Reset()
		_ = s.sendResult(req.ID, map[string]any{"ok": true})
	case "vfs_list":
		var p vfsListParams
		if len(strings.TrimSpace(string(req.Params))) > 0 {
			if err := json.Unmarshal(req.Params, &p); err != nil {
				_ = s.sendError(req.ID, -32602, err.Error())
				return false
			}
		}
		files, err := s.workspace.ListFiles(p.Dir)
		if err != nil {
			_ = s.sendError(req.ID, -32000, err.Error())
			return false
		}
		_ = s.sendResult(req.ID, map[string]any{"files": files})
	case "vfs_read":
		var p vfsReadParams
		if err := json.Unmarshal(req.Params, &p); err != nil {
			_ = s.sendError(req.ID, -32602, err.Error())
			return false
		}
		content, total, truncated, err := s.workspace.ReadFile(p.Path, p.Offset, p.Limit)
		if err != nil {
			_ = s.sendError(req.ID, -32000, err.Error())
			return false
		}
		_ = s.sendResult(req.ID, map[string]any{
			"path":      p.Path,
			"content":   content,
			"bytes":     total,
			"truncated": truncated,
		})
	case "vfs_write":
		var p vfsWriteParams
		if err := json.Unmarshal(req.Params, &p); err != nil {
			_ = s.sendError(req.ID, -32602, err.Error())
			return false
		}
		info, err := s.workspace.WriteFile(p.Path, []byte(p.Content))
		if err != nil {
			_ = s.sendError(req.ID, -32000, err.Error())
			return false
		}
		_ = s.sendResult(req.ID, info)
	case "run_code":
		var p runCodeParams
		if err := json.Unmarshal(req.Params, &p); err != nil {
			_ = s.sendError(req.ID, -32602, err.Error())
			return false
		}
		if p.ResetVFS {
			s.workspace.Reset()
		}
		opts := RunOptions{
			Code:             p.Code,
			Tools:            p.Tools,
			MaxToolCalls:     p.MaxToolCalls,
			ExecutionTime:    time.Duration(p.ExecutionTimeMs) * time.Millisecond,
			WallClockTime:    time.Duration(p.WallClockMs) * time.Millisecond,
			ResultChars:      p.ResultChars,
			LargeResultBytes: p.LargeResultBytes,
			Workspace:        s.workspace,
			CallTool: func(callCtx context.Context, tool string, args map[string]any) (any, error) {
				return s.callHostTool(callCtx, p.RunID, tool, args)
			},
		}
		res := RunCode(ctx, opts)
		_ = s.sendResult(req.ID, res)
	case "shutdown":
		_ = s.sendResult(req.ID, map[string]any{"ok": true})
		return true
	default:
		_ = s.sendError(req.ID, -32601, fmt.Sprintf("unknown method %q", req.Method))
	}
	return false
}

// Serve reads newline-delimited JSON-RPC frames from r until EOF or shutdown.
func (s *Server) Serve(ctx context.Context, r io.Reader) error {
	reqCh := make(chan RPCMessage, 16)
	done := make(chan struct{})
	var wg sync.WaitGroup

	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			select {
			case <-ctx.Done():
				return
			case req, ok := <-reqCh:
				if !ok {
					return
				}
				if s.handleRequest(ctx, req) {
					close(done)
					return
				}
			}
		}
	}()

	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 64*1024), 8*1024*1024)
	var scanErr error
readLoop:
	for scanner.Scan() {
		select {
		case <-done:
			break readLoop
		case <-ctx.Done():
			break readLoop
		default:
		}
		line := scanner.Bytes()
		if len(line) == 0 {
			continue
		}
		var msg RPCMessage
		if err := json.Unmarshal(line, &msg); err != nil {
			_ = s.sendError(nil, -32700, "invalid JSON-RPC frame")
			continue
		}
		// Inbound response to an outbound `host_tool_call` request.
		if msg.Method == "" && len(msg.ID) > 0 {
			var idStr string
			if err := json.Unmarshal(msg.ID, &idStr); err == nil {
				s.pendingMu.Lock()
				ch := s.pending[idStr]
				s.pendingMu.Unlock()
				if ch != nil {
					select {
					case ch <- msg:
					case <-ctx.Done():
						break readLoop
					case <-done:
						break readLoop
					}
				}
			}
			continue
		}
		select {
		case reqCh <- msg:
		case <-done:
			break readLoop
		case <-ctx.Done():
			break readLoop
		}
	}
	if ctx.Err() == nil {
		scanErr = scanner.Err()
	}

	// Close any pending callbacks cleanly on exit.
	s.pendingMu.Lock()
	for id, ch := range s.pending {
		close(ch)
		delete(s.pending, id)
	}
	s.pendingMu.Unlock()

	close(reqCh)
	wg.Wait()
	return scanErr
}

func main() {
	srv := NewServer(os.Stdout)
	if err := srv.Serve(context.Background(), os.Stdin); err != nil {
		fmt.Fprintf(os.Stderr, "ditto-codemode-sidecar error: %v\n", err)
		os.Exit(1)
	}
}
