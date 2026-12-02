import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F8FAFC',
        surface: '#FFFFFF',
        navy: {
          950: '#081B4B',
          900: '#0F172A',
          800: '#1E3A8A',
          700: '#1D4ED8',
        },
        brand: {
          50: '#EEF2FF',
          100: '#E0E7FF',
          500: '#5B4CE2',
          600: '#4F46E5',
          700: '#4338CA',
        },
        rm: {
          500: '#2563EB',
          50: '#EFF6FF',
        },
        chart: {
          indigo: '#4F46E5',
          cobalt: '#2563EB',
          emerald: '#10B981',
          lime: '#84CC16',
          amber: '#F59E0B',
          rose: '#F43F5E',
          cyan: '#06B6D4',
          slate: '#334155',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        '2xl': '1rem',
        xl: '0.75rem',
        lg: '0.5rem',
      },
      boxShadow: {
        card: '0 1px 2px 0 rgba(15, 23, 42, 0.04)',
        'card-hover': '0 4px 12px -2px rgba(15, 23, 42, 0.07)',
        tooltip: '0 10px 25px -5px rgba(15, 23, 42, 0.12), 0 4px 10px -4px rgba(15, 23, 42, 0.06)',
        drawer: '-8px 0 30px rgba(15, 23, 42, 0.10)',
      },
    },
  },
  plugins: [],
};

export default config;
