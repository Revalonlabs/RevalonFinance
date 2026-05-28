'use client';

/**
 * InviteManager — frictionless private-beta invite console for /admin.
 *
 * Goals (founder ergonomics):
 *   • One tap to mint a shareable code (no email required).
 *   • Mint a batch of N codes for spreadsheets / group chats.
 *   • Optional "generate & email" via Resend when you have someone's address.
 *   • Every code ships with copy-to-clipboard for the code, a one-tap redeem
 *     link (/beta?code=…), and a ready-to-paste DM message.
 *   • A live list of recent invites with status (Active / Used / Expired).
 *
 * The heavy lifting (mint, bulk, resend, list) lives in the Go invites service;
 * this component is just a thin, fast control surface.
 */

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, Link2, Mail, MessageSquare, Sparkles, Ticket } from 'lucide-react';
import type { InviteRecord } from '@revalon/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';
import { toUserMessage } from '@/lib/api-errors';
import {
  useCreateInvite,
  useCreateInvitesBulk,
  useInvites,
  useResendInvite,
} from '@/hooks/useAdmin';

function redeemLink(code: string): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://app.revalonlabs.xyz';
  return `${origin}/beta?code=${encodeURIComponent(code)}`;
}

function shareMessage(code: string): string {
  return `You're invited to the Revalon Finance private beta 🎟️\n\nInvite code: ${code}\nRedeem in one tap: ${redeemLink(code)}\n\nYou'll need a connected wallet — the code is single-use.`;
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  } catch {
    toast.error('Could not copy to clipboard');
  }
}

function inviteStatus(
  rec: InviteRecord,
  now: number,
): { label: string; variant: 'success' | 'warning' | 'default' } {
  if (rec.used) return { label: 'Used', variant: 'success' };
  if (new Date(rec.expiresAt).getTime() < now) return { label: 'Expired', variant: 'warning' };
  return { label: 'Active', variant: 'default' };
}

/** Small copy-on-click control with a transient checkmark. */
function CopyChip({
  value,
  label,
  icon: Icon,
  toastLabel,
}: {
  value: string;
  label: string;
  icon: typeof Copy;
  toastLabel: string;
}) {
  const [hit, setHit] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(value, toastLabel);
        setHit(true);
        setTimeout(() => setHit(false), 1400);
      }}
      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
    >
      {hit ? (
        <Check className="h-3.5 w-3.5 text-[var(--green)]" aria-hidden />
      ) : (
        <Icon className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden />
      )}
      {hit ? 'Copied' : label}
    </button>
  );
}

export function InviteManager() {
  const invites = useInvites();
  const createOne = useCreateInvite();
  const createBulk = useCreateInvitesBulk();
  const resend = useResendInvite();

  const emailEnabled = invites.data?.emailEnabled ?? false;

  const [email, setEmail] = useState('');
  const [bulkCount, setBulkCount] = useState('5');
  // Codes minted in this session, freshest first — the "share me now" strip.
  const [freshCodes, setFreshCodes] = useState<string[]>([]);
  const [resendFor, setResendFor] = useState<string | null>(null);
  const [resendEmail, setResendEmail] = useState('');
  // Expiry is relative to "now"; refresh it on an interval so an Active code
  // flips to Expired without a reload. Seeded in the initializer (render-safe).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const records = useMemo(() => invites.data?.invites ?? [], [invites.data]);

  const counts = useMemo(() => {
    let active = 0;
    let used = 0;
    for (const r of records) {
      if (r.used) used += 1;
      else if (new Date(r.expiresAt).getTime() >= now) active += 1;
    }
    return { active, used, total: records.length };
  }, [records, now]);

  const pushFresh = (codes: string[]) => setFreshCodes((prev) => [...codes, ...prev].slice(0, 12));

  const generateOne = () => {
    createOne.mutate(
      {},
      {
        onSuccess: (rec) => {
          pushFresh([rec.inviteCode]);
          void copyText(rec.inviteCode, 'Invite code');
        },
        onError: (e) => toast.error(toUserMessage(e)),
      },
    );
  };

  const generateAndEmail = () => {
    const value = email.trim();
    if (!value) return;
    createOne.mutate(
      { email: value },
      {
        onSuccess: (rec) => {
          pushFresh([rec.inviteCode]);
          if (rec.emailed) toast.success(`Invite emailed to ${value}`);
          else if (rec.emailError) toast.error(`Code minted, email failed: ${rec.emailError}`);
          setEmail('');
        },
        onError: (e) => toast.error(toUserMessage(e)),
      },
    );
  };

  const generateBatch = () => {
    const n = Math.max(1, Math.min(50, Number(bulkCount) || 1));
    createBulk.mutate(n, {
      onSuccess: (res) => {
        pushFresh(res.invites.map((r) => r.inviteCode));
        toast.success(`Minted ${res.invites.length} codes`);
      },
      onError: (e) => toast.error(toUserMessage(e)),
    });
  };

  const doResend = (code: string) => {
    const value = resendEmail.trim();
    if (!value) return;
    resend.mutate(
      { code, email: value },
      {
        onSuccess: () => {
          toast.success(`Resent ${code} to ${value}`);
          setResendFor(null);
          setResendEmail('');
        },
        onError: (e) => toast.error(toUserMessage(e)),
      },
    );
  };

  const minting = createOne.isPending || createBulk.isPending;

  return (
    <Card className={`reveal-section reveal-d-2 ${surfacePremium} overflow-hidden`}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-4">
        <CardTitle className="flex items-center gap-2 text-base font-medium">
          <Ticket className="h-4 w-4 text-[var(--text-muted)]" aria-hidden />
          Beta invites
        </CardTitle>
        <span className="text-xs text-[var(--text-faint)]">
          {counts.active} active · {counts.used} used · {counts.total} total
        </span>
      </CardHeader>

      <CardContent className="space-y-5 px-5 py-5">
        {/* Primary action — one tap mints + copies a shareable code */}
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--text)]">Generate an invite</p>
            <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">
              Mints a single-use code and copies it instantly. No email needed — share by link or
              DM.
            </p>
          </div>
          <Button className="shrink-0 rounded-full" disabled={minting} onClick={generateOne}>
            <Sparkles className="mr-1.5 h-4 w-4" aria-hidden />
            {createOne.isPending ? 'Minting…' : 'Generate code'}
          </Button>
        </div>

        {/* Fresh codes — share-me-now strip */}
        {freshCodes.length > 0 ? (
          <div className="space-y-2 rounded-xl border border-[color-mix(in_srgb,var(--green)_30%,transparent)] bg-[color-mix(in_srgb,var(--green)_8%,transparent)] p-4">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
              Just minted ({freshCodes.length})
            </p>
            <ul className="space-y-2">
              {freshCodes.map((code, i) => (
                <li
                  key={`${code}-${i}`}
                  className="flex flex-col gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg-elevated)] p-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="select-all font-mono text-lg font-semibold tracking-[0.15em] text-[var(--text)]">
                    {code}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyChip value={code} label="Code" icon={Copy} toastLabel="Invite code" />
                    <CopyChip
                      value={redeemLink(code)}
                      label="Link"
                      icon={Link2}
                      toastLabel="Redeem link"
                    />
                    <CopyChip
                      value={shareMessage(code)}
                      label="Message"
                      icon={MessageSquare}
                      toastLabel="Invite message"
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Secondary actions: email + bulk */}
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Email it */}
          <div className="space-y-2 rounded-xl border border-[var(--line)] p-4">
            <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--text)]">
              <Mail className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden />
              Email an invite
            </p>
            <p className="text-[13px] text-[var(--text-muted)]">
              {emailEnabled
                ? 'Mints a code and delivers it via Resend.'
                : 'Resend is not configured — set RESEND_API_KEY to enable email. You can still copy/share codes.'}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && emailEnabled && email.trim()) generateAndEmail();
                }}
                placeholder="trader@email.com"
                disabled={!emailEnabled}
                className="min-w-0 flex-1"
              />
              <Button
                variant="secondary"
                className="shrink-0 rounded-full"
                disabled={!emailEnabled || !email.trim() || createOne.isPending}
                onClick={generateAndEmail}
              >
                Send
              </Button>
            </div>
          </div>

          {/* Bulk */}
          <div className="space-y-2 rounded-xl border border-[var(--line)] p-4">
            <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--text)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden />
              Mint a batch
            </p>
            <p className="text-[13px] text-[var(--text-muted)]">
              Generate up to 50 codes at once for a spreadsheet or group chat.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="number"
                min={1}
                max={50}
                value={bulkCount}
                onChange={(e) => setBulkCount(e.target.value)}
                className="min-w-0 flex-1 mono"
              />
              <Button
                variant="secondary"
                className="shrink-0 rounded-full"
                disabled={createBulk.isPending}
                onClick={generateBatch}
              >
                {createBulk.isPending ? 'Minting…' : 'Generate batch'}
              </Button>
            </div>
          </div>
        </div>
      </CardContent>

      {/* Recent invites */}
      <div className="overflow-x-auto border-t border-[var(--line)]">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-[var(--line)] bg-[var(--surface)] text-left text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
              <th className="p-4">Code</th>
              <th className="p-4">Status</th>
              <th className="p-4">Email</th>
              <th className="p-4">Expires</th>
              <th className="p-4 text-right">Share</th>
            </tr>
          </thead>
          <tbody>
            {invites.isLoading ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-sm text-[var(--text-faint)]">
                  Loading invites…
                </td>
              </tr>
            ) : records.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-sm text-[var(--text-faint)]">
                  No invites yet — generate your first code above.
                </td>
              </tr>
            ) : (
              records.map((rec) => {
                const status = inviteStatus(rec, now);
                const shareable = !rec.used && status.label !== 'Expired';
                return (
                  <tr key={rec.id} className="border-t border-[var(--line)] align-top">
                    <td className="p-4">
                      <span className="select-all font-mono font-medium tracking-[0.12em] text-[var(--text)]">
                        {rec.inviteCode}
                      </span>
                    </td>
                    <td className="p-4">
                      <Badge
                        variant={status.variant}
                        className="rounded-full font-normal normal-case tracking-normal"
                      >
                        {status.label}
                      </Badge>
                    </td>
                    <td className="max-w-[180px] truncate p-4 text-[13px] text-[var(--text-muted)]">
                      {rec.email || '—'}
                    </td>
                    <td className="p-4 font-mono text-xs text-[var(--text-faint)]">
                      {new Date(rec.expiresAt).toLocaleDateString()}
                    </td>
                    <td className="p-4">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {shareable ? (
                          <>
                            <CopyChip
                              value={rec.inviteCode}
                              label="Code"
                              icon={Copy}
                              toastLabel="Invite code"
                            />
                            <CopyChip
                              value={redeemLink(rec.inviteCode)}
                              label="Link"
                              icon={Link2}
                              toastLabel="Redeem link"
                            />
                            {emailEnabled ? (
                              resendFor === rec.inviteCode ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <Input
                                    type="email"
                                    value={resendEmail}
                                    onChange={(e) => setResendEmail(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') doResend(rec.inviteCode);
                                    }}
                                    placeholder="email"
                                    className="h-8 w-40"
                                    autoFocus
                                  />
                                  <Button
                                    size="sm"
                                    className="rounded-full"
                                    disabled={resend.isPending || !resendEmail.trim()}
                                    onClick={() => doResend(rec.inviteCode)}
                                  >
                                    Send
                                  </Button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResendFor(rec.inviteCode);
                                    setResendEmail(rec.email || '');
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
                                >
                                  <Mail
                                    className="h-3.5 w-3.5 text-[var(--text-faint)]"
                                    aria-hidden
                                  />
                                  Email
                                </button>
                              )
                            ) : null}
                          </>
                        ) : (
                          <span className="text-xs text-[var(--text-faint)]">
                            {rec.used ? 'Redeemed' : 'Expired'}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
