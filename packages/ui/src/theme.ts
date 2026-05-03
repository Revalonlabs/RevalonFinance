/**
 * Revalon brand colour palette.
 * Vivid lavender / purple gradients on near-black surfaces.
 */
export const REVALON_PALETTE = {
  // Surface
  bg: '#0a0a0a',
  surface: '#101014',
  surfaceMuted: '#16161c',
  border: '#1f1f29',
  borderStrong: '#2a2a36',
  text: '#f6f6fa',
  textMuted: '#8a8aa0',
  textSubtle: '#5a5a70',

  // Accent — vivid lavender / purple
  primary: '#9021f5', // vivid lavender
  primaryDeep: '#6108d9', // vivid purple
  accent: '#d252fd', // vivid lavender (lighter)
  accentMid: '#b23df8',
  accentSoft: '#dd64fc',

  // Semantic
  success: '#27d49a',
  warn: '#f5b428',
  danger: '#ff3b6b',
} as const;

export type RevalonColor = keyof typeof REVALON_PALETTE;
