import type { Config } from 'tailwindcss'

/**
 * Design system J1 Financeiro — tema escuro estilo FinPoint (docs/CONTRATO.md).
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#0B0B0C', // fundo da página
        frame: '#121213', // "moldura" do app
        card: '#18181A', // cards
        subtle: '#202022', // sub-cards / inputs
        hover: '#1F1F22', // hover de linhas
        line: '#242427', // borda sutil de card / separador de linhas
        edge: '#2A2A2C', // bordas de botões, grid, hachura
        fg: '#F5F5F5', // texto principal
        muted: '#8A8A8E', // texto secundário
        ink: '#0B0B0C', // texto escuro sobre pílulas claras
        orange: { DEFAULT: '#EE4B1F', dark: '#D43F15', soft: 'rgba(238,75,31,0.15)' },
        yellow: { DEFAULT: '#FFC72C', soft: 'rgba(255,199,44,0.15)' },
        positive: { DEFAULT: '#3DDC84', soft: 'rgba(61,220,132,0.15)' },
        negative: { DEFAULT: '#FF5A4E', soft: 'rgba(255,90,78,0.15)' },
        warning: { DEFAULT: '#FFC72C', soft: 'rgba(255,199,44,0.15)' },
      },
      borderRadius: {
        frame: '40px',
        card: '24px',
        sub: '16px',
        field: '14px',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        pop: '0 24px 64px -16px rgba(0,0,0,.7)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'pop-in': {
          from: { opacity: '0', transform: 'translateY(8px) scale(.98)' },
          to: { opacity: '1', transform: 'none' },
        },
        'slide-in': { from: { transform: 'translateX(-100%)' }, to: { transform: 'none' } },
      },
      animation: {
        'fade-in': 'fade-in .15s ease-out',
        'pop-in': 'pop-in .18s ease-out',
        'slide-in': 'slide-in .2s ease-out',
      },
    },
  },
  plugins: [],
} satisfies Config
