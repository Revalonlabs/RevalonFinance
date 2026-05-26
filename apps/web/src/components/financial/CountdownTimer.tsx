'use client';

/**
 * CountdownTimer — counts down to a unix-second target. Used by overdue
 * loans for the grace-period UI.
 */
import { useEffect, useState } from 'react';

import { Duration } from '@/lib/models/duration';

interface Props {
  /** Unix seconds. */
  target: number;
  /** Optional precision — defaults to second */
  precision?: 'second' | 'minute';
  className?: string;
  /** Text rendered when target has passed */
  expiredLabel?: string;
}

export function CountdownTimer({ target, precision, className, expiredLabel = 'expired' }: Props) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const remaining = target - now;
  if (remaining <= 0) {
    return <span className={className}>{expiredLabel}</span>;
  }
  const duration = Duration.fromSeconds(remaining);
  return <span className={className}>{duration.format({ precision })}</span>;
}
