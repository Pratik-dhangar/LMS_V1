/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: 'var(--studio-bg)',
          surface: 'var(--studio-surface)',
          subtle: 'var(--studio-subtle)',
          ink: 'var(--studio-ink)',
          muted: 'var(--studio-muted)',
          line: 'var(--studio-line)',
          brand: 'var(--studio-brand)',
          accent: 'var(--studio-accent)',
          success: 'var(--studio-success)',
          danger: 'var(--studio-danger)',
        },
        brand: {
          burgundy: '#5B1A24',
          dark: '#111827',
          canvas: '#F9FAFB',
        }
      }
    },
      boxShadow: { studio: 'var(--studio-shadow)' },
      borderRadius: { studio: 'var(--studio-radius)' },
  },
  plugins: [],
}
