import type { User } from '@privy-io/react-auth';

function emailLocalPart(email: string): string | null {
  const at = email.indexOf('@');
  if (at <= 0) return null;
  return email.slice(0, at);
}

/**
 * Human-readable label from Privy email / OAuth (Web2-style), when the user has
 * not set a custom profile name in our DB.
 */
export function getPrivyWeb2DisplayHint(user: User | null | undefined): string | null {
  if (!user) return null;
  const g = user.google?.name?.trim();
  if (g) return g;
  const tw = user.twitter?.username?.trim();
  if (tw) return tw.startsWith('@') ? tw : `@${tw}`;
  const gh = user.github?.username?.trim();
  if (gh) return gh;
  const disc = user.discord?.username?.trim();
  if (disc) return disc;
  const em = user.email?.address?.trim();
  if (em) {
    const local = emailLocalPart(em);
    if (local) return local;
  }
  const gmail = user.google?.email?.trim();
  if (gmail) {
    const local = emailLocalPart(gmail);
    if (local) return local;
  }
  return null;
}
