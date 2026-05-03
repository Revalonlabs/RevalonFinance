import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/**/*.{ts,tsx,mdx}',
    '../../packages/ui/src/**/*.{ts,tsx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Vivid lavender palette per Revalon brand brief.
        revalon: {
          50:  '#fbf2ff',
          100: '#f5e0ff',
          200: '#eac0ff',
          300: '#dd64fc', // accent secondary
          400: '#d252fd', // accent primary
          500: '#b23df8', // mid
          600: '#9021f5', // primary cta
          700: '#6108d9', // deep
          800: '#4b0aa8',
          900: '#310872',
          ink:   '#0a0712',
          panel: '#120b1d',
          card:  '#170d27',
          line:  '#241237',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'ui-sans-serif', 'system-ui'],
        mono: ['var(--font-jetbrains)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        glow: '0 0 60px -20px rgba(178, 61, 248, 0.55)',
        edge: '0 1px 0 rgba(255,255,255,0.03), inset 0 1px 0 rgba(255,255,255,0.04)',
      },
      backgroundImage: {
        'revalon-gradient':
          'linear-gradient(135deg, #6108d9 0%, #9021f5 35%, #b23df8 65%, #dd64fc 100%)',
        'panel-gradient':
          'linear-gradient(180deg, rgba(96,8,217,0.10) 0%, rgba(10,7,18,0) 100%)',
      },
    },
  },
  plugins: [],
};

export default config;
