import { describe, expect, it } from 'vitest';

import { Duration } from '@/lib/models/duration';

describe('Duration', () => {
  it('clamps negative durations to zero', () => {
    expect(Duration.fromMs(-1000).isZero()).toBe(true);
    expect(Duration.between(1000, 500).isZero()).toBe(true);
  });

  it('formats compact units', () => {
    expect(Duration.fromSeconds(3661).format()).toBe('1h 1m');
    expect(Duration.fromSeconds(125).format()).toBe('2m 5s');
    expect(Duration.fromSeconds(45).format()).toBe('45s');
    expect(Duration.fromSeconds(86461).format()).toBe('1d 0h');
  });

  it('drops seconds when precision is minute', () => {
    expect(Duration.fromSeconds(125).format({ precision: 'minute' })).toBe('2m');
  });
});
