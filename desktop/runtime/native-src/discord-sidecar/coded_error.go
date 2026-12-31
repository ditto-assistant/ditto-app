package main

// codedError is a sidecar failure that names its own protocol code. errorCode
// reads the code from the type and never guesses it from the message.
type codedError struct {
	code    string
	message string
}

func (e *codedError) Error() string { return e.message }

func invalidRequest(message string) error {
	return &codedError{code: "invalid_request", message: message}
}

func loginFailed(message string) error { return &codedError{code: "login_failed", message: message} }

var errNotConnected error = &codedError{code: "not_connected", message: "Discord is not connected"}
