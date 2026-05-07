/**
 * Health-factor colour bands per spec §12.2:
 *
 *   HF > 1.3      → green (healthy headroom)
 *   1.1 ≤ HF ≤ 1.3 → yellow (watch zone)
 *   1.0 ≤ HF < 1.1 → orange (margin call territory)
 *   HF < 1.0      → red (under-collateralised — liquidation)
 */
export function healthColor(hf: string | number | undefined | null): string {
  if (hf === undefined || hf === null || hf === '') return 'text-revalon-300/70';
  const n = typeof hf === 'string' ? parseFloat(hf) : hf;
  if (Number.isNaN(n)) return 'text-revalon-300/70';
  if (n > 1.3) return 'text-emerald-300';
  if (n >= 1.1) return 'text-yellow-300';
  if (n >= 1.0) return 'text-orange-300';
  return 'text-rose-400';
}
