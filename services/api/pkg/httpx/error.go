// Package httpx defines the canonical API error envelope.
package httpx

import (
	"errors"
	"net/http"

	"github.com/gin-contrib/requestid"
	"github.com/gin-gonic/gin"
)

// APIError is sanitised before being returned to clients.
type APIError struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	RequestID string `json:"requestId,omitempty"`
	Status    int    `json:"-"`
	Details   any    `json:"details,omitempty"`
}

func (e *APIError) Error() string { return e.Code + ": " + e.Message }

// New constructs an APIError with the given status & message.
func New(status int, code, message string) *APIError {
	return &APIError{Code: code, Message: message, Status: status}
}

// Wrap adds details to an existing APIError.
func Wrap(e *APIError, details any) *APIError {
	cp := *e
	cp.Details = details
	return &cp
}

// AbortJSON writes the API error envelope to the response and aborts the chain.
func AbortJSON(c *gin.Context, e *APIError) {
	cp := *e
	if cp.RequestID == "" {
		cp.RequestID = requestid.Get(c)
	}
	c.AbortWithStatusJSON(cp.Status, gin.H{"error": &cp})
}

// AbortFromError converts an arbitrary error to an APIError (500 if unknown) and
// writes it. Internal details are never returned to clients in production.
func AbortFromError(c *gin.Context, err error, fallback string) {
	var apiErr *APIError
	if errors.As(err, &apiErr) {
		AbortJSON(c, apiErr)
		return
	}
	msg := fallback
	if gin.Mode() == gin.DebugMode && err != nil {
		msg = err.Error()
	}
	AbortJSON(c, New(http.StatusInternalServerError, "internal", msg))
}

// Common errors.
var (
	ErrUnauthorized = New(http.StatusUnauthorized, "unauthorized", "authentication required")
	ErrForbidden    = New(http.StatusForbidden, "forbidden", "not authorised")
	ErrBadRequest   = New(http.StatusBadRequest, "bad_request", "invalid request")
	ErrNotFound     = New(http.StatusNotFound, "not_found", "not found")
	ErrConflict     = New(http.StatusConflict, "conflict", "conflict")
	ErrRateLimit    = New(http.StatusTooManyRequests, "rate_limited", "rate limit exceeded")
)
