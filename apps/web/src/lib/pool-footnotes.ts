import type { PoolStats } from '@revalon/types';

const ZONE_LABEL: Record<PoolStats['zone'], string> = {
  idle: 'Idle',
  optimal: 'Optimal',
  high: 'High load',
  critical: 'Critical',
  emergency: 'Emergency',
};

export function poolZoneLabel(zone: PoolStats['zone'] | undefined): string {
  if (!zone) return '—';
  return ZONE_LABEL[zone] ?? zone;
}

/**
 * Factual footnote for “Borrowable now” — only fields returned by GET /pool/stats.
 * No competitor or generic-lender assumptions.
 */
export function borrowablePoolFootnote(stats: PoolStats | undefined): string | undefined {
  if (!stats) return undefined;
  const util = (stats.utilisationBps / 100).toFixed(1);
  const zone = poolZoneLabel(stats.zone);
  const apy = (stats.apyBps / 100).toFixed(2);
  const trail = (stats.trailing30dApyBps / 100).toFixed(2);
  return `Pool ${util}% utilised · ${zone} · APY ${apy}% (30d ${trail}%)`;
}
