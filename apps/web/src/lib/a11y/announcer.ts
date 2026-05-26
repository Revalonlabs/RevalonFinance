/**
 * aria-live announcer — surfaces financial state changes to screen readers.
 *
 * Spec reference: §12 Accessibility. The visual TxDrawer / sonner toasts are
 * not enough for AT users; they need an aria-live region in the DOM that
 * gets new text on every important event ("Loan repaid", "Drift alert",
 * "Deposit confirmed"). We keep a single persistent container and rewrite
 * its textContent for each message, double-tapping via requestAnimationFrame
 * so identical consecutive messages still re-announce.
 */

const CONTAINER_ID = 'revalon-aria-live';

function getContainer(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let el = document.getElementById(CONTAINER_ID);
  if (el) return el;
  el = document.createElement('div');
  el.id = CONTAINER_ID;
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'true');
  // sr-only equivalent — visually hidden but accessible to AT.
  el.style.position = 'absolute';
  el.style.width = '1px';
  el.style.height = '1px';
  el.style.padding = '0';
  el.style.margin = '-1px';
  el.style.overflow = 'hidden';
  el.style.clip = 'rect(0,0,0,0)';
  el.style.whiteSpace = 'nowrap';
  el.style.border = '0';
  document.body.appendChild(el);
  return el;
}

export type AnnouncePriority = 'polite' | 'assertive';

/**
 * Announce a message to screen readers. Use 'polite' for confirmations and
 * 'assertive' for warnings (drift alerts, wallet errors, liquidation events).
 * Returns a noop on the server.
 */
export function announce(message: string, priority: AnnouncePriority = 'polite'): void {
  if (!message) return;
  const el = getContainer();
  if (!el) return;
  el.setAttribute('aria-live', priority);
  el.textContent = '';
  // Force a re-announce even for identical consecutive messages by clearing
  // textContent before setting it on the next animation frame.
  requestAnimationFrame(() => {
    el.textContent = message;
  });
}
