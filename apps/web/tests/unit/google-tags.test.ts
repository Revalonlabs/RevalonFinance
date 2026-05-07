import { describe, expect, it } from 'vitest';

import { shouldLoadGa4, shouldLoadGtm, shouldLoadHotjar } from '@/lib/google-tags';

describe('shouldLoadGa4', () => {
  it('accepts a real GA4 measurement id', () => {
    expect(shouldLoadGa4('G-XYJX4SLTN4')).toBe(true);
  });

  it('rejects empty / undefined / non-GA strings', () => {
    expect(shouldLoadGa4(undefined)).toBe(false);
    expect(shouldLoadGa4('')).toBe(false);
    expect(shouldLoadGa4('G-')).toBe(false); // no actual ID
    expect(shouldLoadGa4('UA-12345')).toBe(false); // legacy UA — we never inject it
    expect(shouldLoadGa4('your-ga-id-here')).toBe(false);
  });

  it('trims whitespace before validating', () => {
    expect(shouldLoadGa4('  G-ABC123  ')).toBe(true);
  });
});

describe('shouldLoadGtm', () => {
  it('accepts a real GTM container', () => {
    expect(shouldLoadGtm('GTM-K7FJ9XQ')).toBe(true);
  });

  it('refuses the .env.example placeholder', () => {
    expect(shouldLoadGtm('GTM-XXXXXXX')).toBe(false);
    expect(shouldLoadGtm('gtm-xxxxxxx')).toBe(false); // case-insensitive guard
  });

  it('rejects empty / unrelated values', () => {
    expect(shouldLoadGtm(undefined)).toBe(false);
    expect(shouldLoadGtm('')).toBe(false);
    expect(shouldLoadGtm('G-XYJX4SLTN4')).toBe(false); // GA4 != GTM
  });
});

describe('shouldLoadHotjar', () => {
  it('accepts a positive integer site id', () => {
    expect(shouldLoadHotjar('1234567')).toBe(true);
    expect(shouldLoadHotjar('42')).toBe(true);
  });

  it('refuses placeholders + non-numeric values', () => {
    expect(shouldLoadHotjar(undefined)).toBe(false);
    expect(shouldLoadHotjar('')).toBe(false);
    expect(shouldLoadHotjar('YOUR_HOTJAR_ID')).toBe(false);
    expect(shouldLoadHotjar('hj-123')).toBe(false);
    expect(shouldLoadHotjar('-1')).toBe(false);
    expect(shouldLoadHotjar('1.5')).toBe(false);
  });

  it('refuses absurdly large or zero ids (sanity-bound)', () => {
    expect(shouldLoadHotjar('0')).toBe(false);
    expect(shouldLoadHotjar('1000000000000')).toBe(false);
  });
});
