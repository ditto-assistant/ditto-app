package main

import (
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bwmarrin/discordgo"
)

func TestOnlyDiscordsAPISignsAnAccountOut(t *testing.T) {
	var refused error = &discordgo.RESTError{Response: &http.Response{Status: "401 Unauthorized", StatusCode: http.StatusUnauthorized}}
	if !isUnauthorizedError(fmt.Errorf("list Discord messages: %w", refused)) {
		t.Error("a 401 from Discord's API must sign the account out")
	}
	for _, err := range []error{
		nil,
		// putAttachment talks to the storage bucket, not to Discord's API.
		fmt.Errorf("upload Discord attachment %q: %w", "photo.png", errors.New("upload returned HTTP 401")),
		fmt.Errorf("upload Discord attachment %q: %w", "HTTP 401 screenshot.png", errors.New("connection reset")),
	} {
		if isUnauthorizedError(err) {
			t.Errorf("%v would sign the account out", err)
		}
	}
}

func TestErrorCodeComesFromTheErrorNotItsText(t *testing.T) {
	for want, err := range map[string]error{
		"invalid_request": invalidRequest("channelId is required"),
		"login_failed":    fmt.Errorf("wrapped: %w", loginFailed("a Discord login is already pending")),
		"not_connected":   errNotConnected,
		"transport_failed": fmt.Errorf("upload Discord attachment %q: %w", "login required, not connected.png",
			errors.New("connection reset")),
	} {
		if got := errorCode(err); got != want {
			t.Errorf("errorCode(%v) = %q, want %q", err, got, want)
		}
	}
}

// Keeps both classifiers above from going back to reading error text.
func TestNoErrorIsRecognisedByItsText(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		file, parseErr := parser.ParseFile(fset, name, nil, 0)
		if parseErr != nil {
			t.Fatal(parseErr)
		}
		for _, decl := range file.Decls {
			for _, pos := range errorTextSearches(decl) {
				t.Errorf("%s: searches an error's text; use errors.As, errors.Is or codedError", fset.Position(pos))
			}
		}
	}
}

func errorTextSearches(root ast.Node) []token.Pos {
	isErrorText := func(expr ast.Expr) bool {
		call, ok := expr.(*ast.CallExpr)
		if !ok || len(call.Args) != 0 {
			return false
		}
		sel, ok := call.Fun.(*ast.SelectorExpr)
		return ok && sel.Sel.Name == "Error"
	}
	holdsErrorText := map[string]bool{}
	ast.Inspect(root, func(n ast.Node) bool {
		if assign, ok := n.(*ast.AssignStmt); ok && len(assign.Lhs) == len(assign.Rhs) {
			for i, rhs := range assign.Rhs {
				if name, isIdent := assign.Lhs[i].(*ast.Ident); isIdent && isErrorText(rhs) {
					holdsErrorText[name.Name] = true
				}
			}
		}
		return true
	})
	var found []token.Pos
	ast.Inspect(root, func(n ast.Node) bool {
		call, ok := n.(*ast.CallExpr)
		if !ok || len(call.Args) == 0 {
			return true
		}
		sel, ok := call.Fun.(*ast.SelectorExpr)
		if !ok {
			return true
		}
		if pkg, isIdent := sel.X.(*ast.Ident); !isIdent || pkg.Name != "strings" {
			return true
		}
		switch sel.Sel.Name {
		case "Contains", "HasPrefix", "HasSuffix", "Index", "EqualFold":
		default:
			return true
		}
		if name, isIdent := call.Args[0].(*ast.Ident); isErrorText(call.Args[0]) || (isIdent && holdsErrorText[name.Name]) {
			found = append(found, call.Pos())
		}
		return true
	})
	return found
}
