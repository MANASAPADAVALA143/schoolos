import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          DEFAULT: 'var(--color-navy)',
          800: 'var(--color-navy-800)',
          900: 'var(--color-navy-900)',
          700: 'var(--color-navy-700)',
        },
        gold: {
          DEFAULT: 'var(--color-gold)',
          light: 'var(--color-gold-light)',
          muted: 'var(--color-gold-muted)',
        },
        teal: {
          DEFAULT: 'var(--color-teal)',
          light: 'var(--color-teal-light)',
          dark: 'var(--color-teal-dark)',
        },
        surface: {
          DEFAULT: 'var(--color-surface)',
          card: 'var(--color-surface-card)',
          subtle: 'var(--color-surface-subtle)',
        },
        status: {
          success: 'var(--color-teal)',
          warning: 'var(--color-amber)',
          danger: 'var(--color-rose)',
        },
      },
      fontFamily: {
        serif: ['"Playfair Display"', 'Georgia', 'serif'],
        sans: ['"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        card: '14px',
      },
      boxShadow: {
        card: '0 1px 3px rgba(11, 31, 58, 0.05), 0 8px 24px -6px rgba(11, 31, 58, 0.06)',
        elevated: '0 4px 16px rgba(11, 31, 58, 0.08), 0 12px 32px -8px rgba(11, 31, 58, 0.12)',
      },
    },
  },
  plugins: [],
};

export default config;
