//go:build windows

// Native Windows hardware security key helper for Ditto Desktop.
// Uses Windows' built-in webauthn.dll (WebAuthNAuthenticatorGetAssertion /
// WebAuthNAuthenticatorMakeCredential) so USB/NFC/BLE FIDO2 security keys
// work natively on Windows 10 1903+ and Windows 11 with OS-managed PIN & touch UI.
//
// Protocol: reads one JSON request on stdin, writes one JSON result on stdout.
package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

const (
	webauthnAPIVersion1              = 1
	webauthnClientDataCurrentVersion = 1
	webauthnRPEntityCurrentVersion   = 1
	webauthnUserEntityCurrentVersion = 1
	webauthnCredParamCurrentVersion  = 1
	webauthnCredCurrentVersion       = 1
	webauthnGetOptionsVersion        = 1
	webauthnMakeOptionsVersion       = 1

	webauthnAttachmentCrossPlatform = 2
	webauthnUVAny                   = 0
	webauthnUVRequired              = 1
	webauthnUVPreferred             = 2
	webauthnUVDiscouraged           = 3
	webauthnAttestationNone         = 1
	webauthnAttestationDirect       = 3

	webauthnTransportUSB      = 0x00000001
	webauthnTransportNFC      = 0x00000002
	webauthnTransportBLE      = 0x00000004
	webauthnTransportInternal = 0x00000010
	webauthnTransportHybrid   = 0x00000020
)

type webauthnClientData struct {
	Version          uint32
	ClientDataJSON   uint32
	ClientDataPtr    *byte
	HashAlgID        *uint16
}

type webauthnRPEntity struct {
	Version uint32
	ID      *uint16
	Name    *uint16
	Icon    *uint16
}

type webauthnUserEntity struct {
	Version     uint32
	IDLen       uint32
	IDPtr       *byte
	Name        *uint16
	Icon        *uint16
	DisplayName *uint16
}

type webauthnCoseCredentialParam struct {
	Version uint32
	Type    *uint16
	Alg     int32
}

type webauthnCoseCredentialParams struct {
	Count uint32
	Ptr   *webauthnCoseCredentialParam
}

type webauthnCredential struct {
	Version        uint32
	IDLen          uint32
	IDPtr          *byte
	Type           *uint16
	Transports     uint32
}

type webauthnCredentials struct {
	Count uint32
	Ptr   *webauthnCredential
}

// Mirrors WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS (v1) from Microsoft's webauthn.h:
// CredentialList (WEBAUTHN_CREDENTIALS) and Extensions are embedded by value in v1.
type webauthnGetAssertionOptions struct {
	Version                   uint32
	TimeoutMilliseconds       uint32
	AllowCredentials          webauthnCredentials
	ExtensionsCount           uint32
	ExtensionsPtr             uintptr
	AuthenticatorAttachment   uint32
	UserVerification          uint32
	Flags                     uint32
}

// Mirrors WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS (v1) from Microsoft's webauthn.h:
// CredentialList (WEBAUTHN_CREDENTIALS) and Extensions are embedded by value in v1.
type webauthnMakeCredentialOptions struct {
	Version                   uint32
	TimeoutMilliseconds       uint32
	ExcludeCredentials        webauthnCredentials
	ExtensionsCount           uint32
	ExtensionsPtr             uintptr
	AuthenticatorAttachment   uint32
	RequireResidentKey        int32
	UserVerification          uint32
	AttestationPreference     uint32
	Flags                     uint32
}

type webauthnAssertion struct {
	Version              uint32
	AuthenticatorDataLen uint32
	AuthenticatorDataPtr *byte
	SignatureLen         uint32
	SignaturePtr         *byte
	Credential           webauthnCredential
	UserIDLen            uint32
	UserIDPtr            *byte
}

// Mirrors WEBAUTHN_CREDENTIAL_ATTESTATION up through v3 (dwUsedTransport) in webauthn.h.
type webauthnCredentialAttestation struct {
	Version              uint32
	FormatType           *uint16
	AuthenticatorDataLen uint32
	AuthenticatorDataPtr *byte
	AttestationLen       uint32
	AttestationPtr       *byte
	AttestationDecode    uint32
	AttestationObjPtr    uintptr
	AttestationObjectLen uint32
	AttestationObjectPtr *byte
	CredentialIDLen      uint32
	CredentialIDPtr      *byte
	// Added in WEBAUTHN_CREDENTIAL_ATTESTATION_VERSION_2:
	ExtensionsCount      uint32
	ExtensionsPtr        uintptr
	// Added in WEBAUTHN_CREDENTIAL_ATTESTATION_VERSION_3:
	UsedTransport        uint32
}

type helperRequest struct {
	Operation          string `json:"operation"`
	RPID               string `json:"rpId"`
	RPName             string `json:"rpName"`
	ClientDataJSON     string `json:"clientDataJSON"`
	TimeoutMs          uint32 `json:"timeoutMs"`
	ParentHwnd         string `json:"parentHwnd"`
	UserVerification       string `json:"userVerification"`
	ResidentKey            string `json:"residentKey"`
	Attestation            string `json:"attestation"`
	AuthenticatorSelection *struct {
		ResidentKey        string `json:"residentKey"`
		RequireResidentKey bool   `json:"requireResidentKey"`
		UserVerification   string `json:"userVerification"`
	} `json:"authenticatorSelection"`
	User               *struct {
		ID          string `json:"id"`
		Name        string `json:"name"`
		DisplayName string `json:"displayName"`
	} `json:"user"`
	PubKeyCredParams []struct {
		Alg int32 `json:"alg"`
	} `json:"pubKeyCredParams"`
	AllowCredentials []struct {
		ID string `json:"id"`
	} `json:"allowCredentials"`
	ExcludeCredentials []struct {
		ID string `json:"id"`
	} `json:"excludeCredentials"`
}

func utf16Ptr(s string) *uint16 {
	u := utf16.Encode([]rune(s + "\x00"))
	return &u[0]
}

func b64urlDecode(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(strings.TrimSpace(s), "="))
}

func b64urlEncode(b []byte) string {
	return base64.RawURLEncoding.EncodeToString(b)
}

func mapUV(s string) uint32 {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "required":
		return webauthnUVRequired
	case "discouraged":
		return webauthnUVDiscouraged
	default:
		return webauthnUVPreferred
	}
}

func emit(v any) {
	b, _ := json.Marshal(v)
	_, _ = os.Stdout.Write(append(b, '\n'))
}

func fail(name, code, msg string) {
	emit(map[string]any{
		"ok":        false,
		"errorName": name,
		"errorCode": code,
		"error":     msg,
	})
}

func copyBytes(ptr *byte, length uint32) []byte {
	if ptr == nil || length == 0 {
		return nil
	}
	return append([]byte(nil), unsafe.Slice(ptr, length)...)
}

func main() {
	for _, arg := range os.Args[1:] {
		if arg == "--self-test" {
			h := sha256.Sum256([]byte("ditto-win-webauthn-self-test"))
			if len(h) != 32 {
				os.Exit(1)
			}
			emit(map[string]any{"ok": true, "selfTest": true, "platform": "win32"})
			return
		}
	}

	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 256<<10))
	if err != nil {
		fail("OperationError", "read_stdin", err.Error())
		return
	}
	var req helperRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		fail("TypeError", "invalid_request", err.Error())
		return
	}

	dll := syscall.NewLazyDLL("webauthn.dll")
	if err := dll.Load(); err != nil {
		fail("NotSupportedError", "webauthn_dll_missing", "Windows WebAuthn API is not available on this system.")
		return
	}
	// Use Ditto Desktop's explicit window handle when provided, or a null HWND
	// fallback so Windows WebAuthn UI is never parented to an unrelated foreground app.
	var hwnd uintptr
	if trimmed := strings.TrimSpace(req.ParentHwnd); trimmed != "" {
		if parsed, parseErr := strconv.ParseUint(trimmed, 10, 64); parseErr == nil {
			hwnd = uintptr(parsed)
		}
	}

	cdBytes, err := b64urlDecode(req.ClientDataJSON)
	if err != nil || len(cdBytes) == 0 {
		fail("TypeError", "invalid_client_data", "Missing clientDataJSON.")
		return
	}
	if req.TimeoutMs < 5000 || req.TimeoutMs > 120000 {
		req.TimeoutMs = 90000
	}

	sha256Alg := utf16Ptr("SHA-256")
	pubKeyType := utf16Ptr("public-key")
	cd := webauthnClientData{
		Version:        webauthnClientDataCurrentVersion,
		ClientDataJSON: uint32(len(cdBytes)),
		ClientDataPtr:  &cdBytes[0],
		HashAlgID:      sha256Alg,
	}

	findProcs := func(names ...string) ([]*syscall.LazyProc, error) {
		procs := make([]*syscall.LazyProc, len(names))
		for i, name := range names {
			p := dll.NewProc(name)
			if findErr := p.Find(); findErr != nil {
				return nil, fmt.Errorf("%s unavailable: %w", name, findErr)
			}
			procs[i] = p
		}
		return procs, nil
	}

	switch req.Operation {
	case "get":
		procs, procErr := findProcs("WebAuthNAuthenticatorGetAssertion", "WebAuthNFreeAssertion")
		if procErr != nil {
			fail("NotSupportedError", "webauthn_api_unsupported", "Windows WebAuthn API exports are not supported on this version of Windows.")
			return
		}
		procGet, procFree := procs[0], procs[1]
		creds, credList, keepalive := buildCredentials(req.AllowCredentials, pubKeyType)
		opts := webauthnGetAssertionOptions{
			Version:                 webauthnGetOptionsVersion,
			TimeoutMilliseconds:     req.TimeoutMs,
			AllowCredentials:        creds,
			AuthenticatorAttachment: webauthnAttachmentCrossPlatform,
			UserVerification:        mapUV(req.UserVerification),
		}
		rpID := utf16Ptr(req.RPID)
		emit(map[string]any{"event": "touch_required"})
		var assertionPtr *webauthnAssertion
		hr, _, _ := procGet.Call(
			hwnd,
			uintptr(unsafe.Pointer(rpID)),
			uintptr(unsafe.Pointer(&cd)),
			uintptr(unsafe.Pointer(&opts)),
			uintptr(unsafe.Pointer(&assertionPtr)),
		)
		runtime.KeepAlive(&cd)
		runtime.KeepAlive(&opts)
		runtime.KeepAlive(keepalive)
		runtime.KeepAlive(credList)
		runtime.KeepAlive(cdBytes)
		runtime.KeepAlive(sha256Alg)
		runtime.KeepAlive(pubKeyType)
		runtime.KeepAlive(rpID)
		if hr32 := uint32(hr); hr32 != 0 || assertionPtr == nil {
			fail("NotAllowedError", fmt.Sprintf("win_hr_0x%x", hr32), winHResultMessage(hr32))
			return
		}
		defer procFree.Call(uintptr(unsafe.Pointer(assertionPtr)))

		credID := copyBytes(assertionPtr.Credential.IDPtr, assertionPtr.Credential.IDLen)
		authData := copyBytes(assertionPtr.AuthenticatorDataPtr, assertionPtr.AuthenticatorDataLen)
		sig := copyBytes(assertionPtr.SignaturePtr, assertionPtr.SignatureLen)
		userHandle := copyBytes(assertionPtr.UserIDPtr, assertionPtr.UserIDLen)

		out := map[string]any{
			"id":                      b64urlEncode(credID),
			"rawId":                   b64urlEncode(credID),
			"type":                    "public-key",
			"authenticatorAttachment": "cross-platform",
			"clientDataJSON":          req.ClientDataJSON,
			"authenticatorData":       b64urlEncode(authData),
			"signature":               b64urlEncode(sig),
		}
		if len(userHandle) > 0 {
			out["userHandle"] = b64urlEncode(userHandle)
		}
		emit(map[string]any{"ok": true, "credential": out})

	case "create":
		if req.User == nil {
			fail("TypeError", "missing_user", "Missing user info for credential creation.")
			return
		}
		userIDBytes, err := b64urlDecode(req.User.ID)
		if err != nil || len(userIDBytes) == 0 {
			fail("TypeError", "invalid_user_id", "Invalid user id.")
			return
		}
		procs, procErr := findProcs("WebAuthNAuthenticatorMakeCredential", "WebAuthNFreeCredentialAttestation")
		if procErr != nil {
			fail("NotSupportedError", "webauthn_api_unsupported", "Windows WebAuthn API exports are not supported on this version of Windows.")
			return
		}
		procMake, procFree := procs[0], procs[1]

		rpName := req.RPName
		if strings.TrimSpace(rpName) == "" {
			rpName = req.RPID
		}
		rp := webauthnRPEntity{
			Version: webauthnRPEntityCurrentVersion,
			ID:      utf16Ptr(req.RPID),
			Name:    utf16Ptr(rpName),
		}
		user := webauthnUserEntity{
			Version:     webauthnUserEntityCurrentVersion,
			IDLen:       uint32(len(userIDBytes)),
			IDPtr:       &userIDBytes[0],
			Name:        utf16Ptr(req.User.Name),
			DisplayName: utf16Ptr(req.User.DisplayName),
		}
		algs := []int32{-7, -8, -257}
		if len(req.PubKeyCredParams) > 0 {
			algs = algs[:0]
			for _, p := range req.PubKeyCredParams {
				algs = append(algs, p.Alg)
			}
		}
		paramItems := make([]webauthnCoseCredentialParam, len(algs))
		for i, alg := range algs {
			paramItems[i] = webauthnCoseCredentialParam{
				Version: webauthnCredParamCurrentVersion,
				Type:    pubKeyType,
				Alg:     alg,
			}
		}
		params := webauthnCoseCredentialParams{
			Count: uint32(len(paramItems)),
			Ptr:   &paramItems[0],
		}
		exclude, exclList, keepalive := buildCredentials(req.ExcludeCredentials, pubKeyType)
		var reqRK int32
		if strings.EqualFold(req.ResidentKey, "required") ||
			(req.AuthenticatorSelection != nil &&
				(strings.EqualFold(req.AuthenticatorSelection.ResidentKey, "required") ||
					req.AuthenticatorSelection.RequireResidentKey)) {
			reqRK = 1
		}
		uvStr := req.UserVerification
		if uvStr == "" && req.AuthenticatorSelection != nil {
			uvStr = req.AuthenticatorSelection.UserVerification
		}
		attPref := uint32(webauthnAttestationNone)
		if strings.EqualFold(req.Attestation, "direct") {
			attPref = webauthnAttestationDirect
		}
		opts := webauthnMakeCredentialOptions{
			Version:                 webauthnMakeOptionsVersion,
			TimeoutMilliseconds:     req.TimeoutMs,
			ExcludeCredentials:      exclude,
			AuthenticatorAttachment: webauthnAttachmentCrossPlatform,
			RequireResidentKey:      reqRK,
			UserVerification:        mapUV(uvStr),
			AttestationPreference:   attPref,
		}
		emit(map[string]any{"event": "touch_required"})
		var attPtr *webauthnCredentialAttestation
		hr, _, _ := procMake.Call(
			hwnd,
			uintptr(unsafe.Pointer(&rp)),
			uintptr(unsafe.Pointer(&user)),
			uintptr(unsafe.Pointer(&params)),
			uintptr(unsafe.Pointer(&cd)),
			uintptr(unsafe.Pointer(&opts)),
			uintptr(unsafe.Pointer(&attPtr)),
		)
		runtime.KeepAlive(&rp)
		runtime.KeepAlive(&user)
		runtime.KeepAlive(&params)
		runtime.KeepAlive(&cd)
		runtime.KeepAlive(&opts)
		runtime.KeepAlive(keepalive)
		runtime.KeepAlive(exclList)
		runtime.KeepAlive(paramItems)
		runtime.KeepAlive(userIDBytes)
		runtime.KeepAlive(cdBytes)
		runtime.KeepAlive(sha256Alg)
		runtime.KeepAlive(pubKeyType)
		if hr32 := uint32(hr); hr32 != 0 || attPtr == nil {
			fail("NotAllowedError", fmt.Sprintf("win_hr_0x%x", hr32), winHResultMessage(hr32))
			return
		}
		defer procFree.Call(uintptr(unsafe.Pointer(attPtr)))

		credID := copyBytes(attPtr.CredentialIDPtr, attPtr.CredentialIDLen)
		attObj := copyBytes(attPtr.AttestationObjectPtr, attPtr.AttestationObjectLen)
		out := map[string]any{
			"id":                      b64urlEncode(credID),
			"rawId":                   b64urlEncode(credID),
			"type":                    "public-key",
			"authenticatorAttachment": "cross-platform",
			"clientDataJSON":          req.ClientDataJSON,
			"attestationObject":       b64urlEncode(attObj),
		}
		if attPtr.Version >= 3 {
			if transports := mapWinTransports(attPtr.UsedTransport); len(transports) > 0 {
				out["transports"] = transports
			}
		}
		emit(map[string]any{"ok": true, "credential": out})

	default:
		fail("TypeError", "unsupported_operation", errors.New("unsupported operation").Error())
	}
}

func mapWinTransports(bits uint32) []string {
	var out []string
	if bits&webauthnTransportUSB != 0 {
		out = append(out, "usb")
	}
	if bits&webauthnTransportNFC != 0 {
		out = append(out, "nfc")
	}
	if bits&webauthnTransportBLE != 0 {
		out = append(out, "ble")
	}
	if bits&webauthnTransportHybrid != 0 {
		out = append(out, "hybrid")
	}
	if bits&webauthnTransportInternal != 0 {
		out = append(out, "internal")
	}
	return out
}

func buildCredentials(items []struct {
	ID string `json:"id"`
}, pubKeyType *uint16) (webauthnCredentials, []webauthnCredential, [][]byte) {
	if len(items) == 0 {
		return webauthnCredentials{}, nil, nil
	}
	list := make([]webauthnCredential, 0, len(items))
	keep := make([][]byte, 0, len(items))
	for _, it := range items {
		raw, err := b64urlDecode(it.ID)
		if err != nil || len(raw) == 0 {
			continue
		}
		keep = append(keep, raw)
		list = append(list, webauthnCredential{
			Version: webauthnCredCurrentVersion,
			IDLen:   uint32(len(raw)),
			IDPtr:   &raw[0],
			Type:    pubKeyType,
		})
	}
	if len(list) == 0 {
		return webauthnCredentials{}, nil, nil
	}
	return webauthnCredentials{
		Count: uint32(len(list)),
		Ptr:   &list[0],
	}, list, keep
}

func winHResultMessage(hr uint32) string {
	switch hr {
	case 0x8009002D, 0x800704C7:
		return "Security key operation was cancelled."
	case 0x8009002E:
		return "Security key operation timed out."
	case 0x80090031:
		return "No matching credential found on this security key."
	case 0x80090030:
		return "This security key is already registered."
	default:
		return "Windows security key verification failed."
	}
}
