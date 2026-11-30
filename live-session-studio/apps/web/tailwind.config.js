/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          burgundy: '#5B1A24',
          dark: '#111827',
          canvas: '#F9FAFB',
        }
      }
    },
  },
  plugins: [],
}
