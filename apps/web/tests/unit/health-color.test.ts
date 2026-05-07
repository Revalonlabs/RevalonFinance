import { describe, expect, it } from 'vitest';
import { healthColor } from '@/lib/health-color';

describe('healthColor — colour bands match spec §12.2', () => {
  it('green when HF > 1.3', () => {
    expect(healthColor(1.31)).toBe('text-emerald-300');
    expect(healthColor('1.50')).toBe('text-emerald-300');
    expect(healthColor(99)).toBe('text-emerald-300');
  });

  it('yellow for 1.1 ≤ HF ≤ 1.3', () => {
    expect(healthColor(1.3)).toBe('text-yellow-300');
    expect(healthColor(1.2)).toBe('text-yellow-300');
    expect(healthColor('1.10')).toBe('text-yellow-300');
  });

  it('orange for 1.0 ≤ HF < 1.1', () => {
    expect(healthColor(1.0)).toBe('text-orange-300');
    expect(healthColor('1.05')).toBe('text-orange-300');
  });

  it('red for HF < 1.0 (under-collateralised)', () => {
    expect(healthColor(0.99)).toBe('text-rose-400');
    expect(healthColor('0.5')).toBe('text-rose-400');
    expect(healthColor(0)).toBe('text-rose-400');
  });

  it('falls back to muted neutral for missing / non-numeric values', () => {
    expect(healthColor(undefined)).toBe('text-revalon-300/70');
    expect(healthColor(null)).toBe('text-revalon-300/70');
    expect(healthColor('')).toBe('text-revalon-300/70');
    expect(healthColor('not a number')).toBe('text-revalon-300/70');
  });
});
