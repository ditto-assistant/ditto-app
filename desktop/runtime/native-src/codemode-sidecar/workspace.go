package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	gobash "github.com/omniaura/go-bash"
	"github.com/spf13/afero"
)

const (
	defaultMaxWorkspaceBytes = 32 << 20 // 32 MiB
	defaultMaxWorkspaceFiles = 256
	maxBashScriptBytes       = 256 << 10 // 256 KiB
	maxBashInputBytes        = 1 << 20   // 1 MiB
	maxBashOutputBytes       = 512 << 10 // 512 KiB
	maxBashCommands          = 64
	defaultBashTimeout       = 3 * time.Second
	maxBashTimeout           = 5 * time.Second
)

var safeToolSlugRe = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

// FileInfo describes a file in the ephemeral in-memory VFS.
type FileInfo struct {
	Path  string `json:"path"`
	Bytes int64  `json:"bytes"`
}

// BashResult is returned from virtual bash execution inside the in-memory VFS.
type BashResult struct {
	Stdout   string `json:"stdout"`
	Stderr   string `json:"stderr"`
	ExitCode int    `json:"exit_code"`
}

// VFSWorkspace holds an isolated, pure-Go in-memory virtual filesystem (`afero.MemMapFs`)
// with `/results` mirroring for large tool outputs and pure-Go `go-bash` pipelines.
// Zero host filesystem access is ever granted.
type VFSWorkspace struct {
	mu       sync.Mutex
	fs       afero.Fs
	maxBytes int
	maxFiles int
	seq      int
}

func NewVFSWorkspace(maxBytes, maxFiles int) *VFSWorkspace {
	if maxBytes <= 0 {
		maxBytes = defaultMaxWorkspaceBytes
	}
	if maxFiles <= 0 {
		maxFiles = defaultMaxWorkspaceFiles
	}
	w := &VFSWorkspace{
		maxBytes: maxBytes,
		maxFiles: maxFiles,
	}
	w.Reset()
	return w
}

func (w *VFSWorkspace) Reset() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.fs = afero.NewMemMapFs()
	_ = w.fs.MkdirAll("/results", 0o700)
	_ = w.fs.MkdirAll("/tmp", 0o700)
	w.seq = 0
}

func cleanVirtualPath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsRune(trimmed, '\x00') {
		return "", fmt.Errorf("invalid virtual path %q", raw)
	}
	cleaned := path.Clean("/" + trimmed)
	if cleaned == "/" {
		return "", fmt.Errorf("invalid virtual path %q", raw)
	}
	return cleaned, nil
}

func (w *VFSWorkspace) usageLocked() (int64, int, error) {
	var totalBytes int64
	var fileCount int
	err := afero.Walk(w.fs, "/", func(p string, info fs.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if info.IsDir() {
			return nil
		}
		fileCount++
		totalBytes += info.Size()
		return nil
	})
	return totalBytes, fileCount, err
}

func (w *VFSWorkspace) WriteFile(virtualPath string, contents []byte) (FileInfo, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	clean, err := cleanVirtualPath(virtualPath)
	if err != nil {
		return FileInfo{}, err
	}
	totalBytes, fileCount, err := w.usageLocked()
	if err != nil {
		return FileInfo{}, err
	}
	var existingSize int64
	exists := false
	if st, statErr := w.fs.Stat(clean); statErr == nil && !st.IsDir() {
		exists = true
		existingSize = st.Size()
	}
	nextFiles := fileCount
	if !exists {
		nextFiles++
	}
	nextBytes := totalBytes - existingSize + int64(len(contents))
	if nextFiles > w.maxFiles {
		return FileInfo{}, fmt.Errorf("virtual workspace file limit exceeded (%d)", w.maxFiles)
	}
	if nextBytes > int64(w.maxBytes) {
		return FileInfo{}, fmt.Errorf("virtual workspace byte quota exceeded (%d bytes)", w.maxBytes)
	}
	if err := w.fs.MkdirAll(path.Dir(clean), 0o700); err != nil {
		return FileInfo{}, err
	}
	if err := afero.WriteFile(w.fs, clean, contents, 0o600); err != nil {
		return FileInfo{}, err
	}
	return FileInfo{Path: clean, Bytes: int64(len(contents))}, nil
}

func (w *VFSWorkspace) WriteResult(toolName string, contents []byte, ext string) (FileInfo, error) {
	w.mu.Lock()
	w.seq++
	seq := w.seq
	w.mu.Unlock()

	slug := safeToolSlugRe.ReplaceAllString(strings.TrimSpace(toolName), "_")
	if slug == "" {
		slug = "tool"
	}
	if len(slug) > 48 {
		slug = slug[:48]
	}
	if ext == "" {
		ext = ".json"
	}
	if !strings.HasPrefix(ext, ".") {
		ext = "." + ext
	}
	virtualPath := fmt.Sprintf("/results/%03d_%s%s", seq, slug, ext)
	return w.WriteFile(virtualPath, contents)
}

func (w *VFSWorkspace) ReadFile(virtualPath string, offset, limit int) (string, int, bool, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	clean, err := cleanVirtualPath(virtualPath)
	if err != nil {
		return "", 0, false, err
	}
	data, err := afero.ReadFile(w.fs, clean)
	if err != nil {
		return "", 0, false, err
	}
	total := len(data)
	if offset < 0 {
		offset = 0
	}
	if offset > total {
		offset = total
	}
	if limit <= 0 || limit > maxBashOutputBytes {
		limit = maxBashOutputBytes
	}
	end := offset + limit
	truncated := false
	if end < total {
		truncated = true
	} else {
		end = total
	}
	return string(data[offset:end]), total, truncated, nil
}

func (w *VFSWorkspace) ListFiles(dir string) ([]FileInfo, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	root := "/"
	if strings.TrimSpace(dir) != "" && strings.TrimSpace(dir) != "/" {
		clean, err := cleanVirtualPath(dir)
		if err != nil {
			return nil, err
		}
		root = clean
	}
	var out []FileInfo
	err := afero.Walk(w.fs, root, func(p string, info fs.FileInfo, walkErr error) error {
		if walkErr != nil {
			if errors.Is(walkErr, fs.ErrNotExist) {
				return nil
			}
			return walkErr
		}
		if info.IsDir() {
			return nil
		}
		out = append(out, FileInfo{Path: p, Bytes: info.Size()})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

func (w *VFSWorkspace) RunBash(ctx context.Context, script string, stdin []byte, timeout time.Duration) (BashResult, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if len(script) > maxBashScriptBytes {
		return BashResult{}, fmt.Errorf("bash script exceeds %d-byte limit", maxBashScriptBytes)
	}
	if len(stdin) > maxBashInputBytes {
		return BashResult{}, fmt.Errorf("bash stdin exceeds %d-byte limit; store data under /results instead", maxBashInputBytes)
	}
	if timeout <= 0 {
		timeout = defaultBashTimeout
	}
	if timeout > maxBashTimeout {
		timeout = maxBashTimeout
	}

	shell := gobash.New(
		gobash.WithFS(w.fs),
		gobash.WithFSQuota(int64(w.maxBytes), w.maxFiles),
		gobash.WithLimits(maxBashOutputBytes, maxBashScriptBytes, maxBashCommands),
		gobash.WithTimeout(timeout),
	)
	res, err := shell.RunInput(ctx, script, bytes.NewReader(stdin))
	if err != nil {
		return BashResult{}, err
	}
	if res.StdoutTruncated {
		return BashResult{}, fmt.Errorf("bash stdout exceeded %d-byte limit; filter with jq, grep, or head", maxBashOutputBytes)
	}
	return BashResult{
		Stdout:   res.Stdout,
		Stderr:   res.Stderr,
		ExitCode: res.ExitCode,
	}, nil
}
