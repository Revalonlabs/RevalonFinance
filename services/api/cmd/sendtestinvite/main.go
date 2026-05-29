// Command sendtestinvite mints ONE real, redeemable invite code (persisted to
// the invites table) and emails it via Resend. One-off operator tool for
// verifying the end-to-end invite + email pipeline outside the admin UI.
//
// Usage (env loaded from repo .env):
//
//	go run ./cmd/sendtestinvite you@example.com
//
// Required env: DATABASE_URL, INVITE_SIGNING_KEY, RESEND_API_KEY,
// RESEND_FROM_EMAIL. Optional: APP_BASE_URL (for the one-tap redeem link).
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/invites"
)

const adminWallet = "0x69b54db3f0e80ece0a73ca253da47a550054c497"

func main() {
	email := "meetjn2542@gmail.com"
	if len(os.Args) > 1 && strings.TrimSpace(os.Args[1]) != "" {
		email = strings.TrimSpace(os.Args[1])
	}

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		log.Fatal("DATABASE_URL is required")
	}
	signing := os.Getenv("INVITE_SIGNING_KEY")
	if signing == "" {
		log.Fatal("INVITE_SIGNING_KEY is required")
	}
	resendKey := os.Getenv("RESEND_API_KEY")
	if resendKey == "" {
		log.Fatal("RESEND_API_KEY is required to send the email")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pool, err := db.Open(ctx, dbURL)
	if err != nil {
		log.Fatalf("open db: %v", err)
	}

	baseURL := strings.TrimRight(getenv("APP_BASE_URL", "https://app.revalonlabs.xyz"), "/")
	mailer, err := invites.NewResendMailer(resendKey, os.Getenv("RESEND_FROM_EMAIL"), baseURL)
	if err != nil {
		log.Fatalf("resend mailer: %v", err)
	}

	svc := invites.NewService(invites.NewStore(pool), signing, nil, mailer)

	rec, err := svc.Create(ctx, invites.CreateInput{
		Email:     email,
		InvitedBy: adminWallet,
	})
	if err != nil {
		log.Fatalf("create invite: %v", err)
	}

	emailed := false
	if rec.Emailed != nil {
		emailed = *rec.Emailed
	}
	fmt.Printf("\n✓ Invite minted\n  email:    %s\n  code:     %s\n  link:     %s/beta?code=%s\n  emailed:  %v\n  emailErr: %q\n  expires:  %s\n\n",
		email, rec.InviteCode, baseURL, rec.InviteCode, emailed, rec.EmailError, rec.ExpiresAt.Format(time.RFC3339))
}

func getenv(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
