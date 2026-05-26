import { afterEach, describe, expect, it } from 'vitest';

import { announce } from '@/lib/a11y/announcer';

describe('announce', () => {
  afterEach(() => {
    const el = document.getElementById('revalon-aria-live');
    if (el) el.remove();
  });

  it('creates the aria-live container exactly once', () => {
    announce('Loan repaid');
    announce('Drift alert', 'assertive');
    const els = document.querySelectorAll('#revalon-aria-live');
    expect(els.length).toBe(1);
  });

  it('switches priority when assertive is requested', async () => {
    announce('hello');
    let el = document.getElementById('revalon-aria-live')!;
    expect(el.getAttribute('aria-live')).toBe('polite');
    announce('uh oh', 'assertive');
    el = document.getElementById('revalon-aria-live')!;
    expect(el.getAttribute('aria-live')).toBe('assertive');
  });

  it('writes the message into the container on the next frame', async () => {
    announce('Deposit confirmed');
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    const el = document.getElementById('revalon-aria-live')!;
    expect(el.textContent).toBe('Deposit confirmed');
  });
});
