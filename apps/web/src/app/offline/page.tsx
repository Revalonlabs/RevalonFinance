/**
 * Static offline fallback page.
 *
 * Served by the service worker when the user is offline and navigates to a
 * route that hasn't been cached. Keep this page intentionally tiny — no
 * client JS bundle, no data fetching.
 *
 * Spec reference: §17 Offline Resilience.
 */

export const dynamic = 'force-static';

export const metadata = {
  title: 'Offline · Revalon Finance',
  description: 'You are offline. Reconnect to view your loans and positions.',
};

export default function OfflinePage() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-6 px-6 py-16 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-[var(--text)]">
        <svg
          aria-hidden="true"
          width={28}
          height={28}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.55a11 11 0 0 1 14.08 0" />
          <path d="M1.42 9a16 16 0 0 1 21.16 0" />
          <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
          <line x1="12" y1="20" x2="12.01" y2="20" />
          <line x1="2" y1="2" x2="22" y2="22" />
        </svg>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">You are offline</h1>
      <p className="text-sm leading-relaxed text-[var(--text-muted)]">
        Live loan, portfolio, and quote data require an active connection. Once you reconnect, the
        app will resume in real time.
      </p>
      <p className="font-mono text-[11px] text-[var(--text-faint)]">
        Pending transactions are preserved locally and will surface again automatically.
      </p>
    </div>
  );
}
