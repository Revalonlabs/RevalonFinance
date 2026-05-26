'use client';

/**
 * RealtimeIndicator — green/amber dot reflecting the SSE connection state.
 * Rendered in the header when authenticated.
 */
import { useRealtime } from '@/lib/realtime/RealtimeProvider';

export function RealtimeIndicator({ className }: { className?: string }) {
  const { connected, reconnects } = useRealtime();
  const color = connected ? '#059669' : reconnects > 0 ? '#d97706' : '#9ca3af';
  const label = connected
    ? 'Real-time updates connected'
    : reconnects > 0
      ? 'Reconnecting…'
      : 'Connecting…';
  return (
    <span
      className={
        'inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] ' + (className ?? '')
      }
      title={label}
    >
      <span
        className="inline-block h-1.5 w-1.5 rounded-full"
        style={{
          background: color,
          boxShadow: connected ? `0 0 6px ${color}` : 'none',
        }}
        aria-hidden
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
