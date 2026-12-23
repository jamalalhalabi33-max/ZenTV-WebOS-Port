/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      opacity: {
        92: '0.92',
      },
      spacing: {
        13: '3.25rem',
      },
      fontFamily: {
        sans: ['"Space Grotesk"', '"Plus Jakarta Sans"', '"Cairo"', 'sans-serif'],
        display: ['"Unbounded"', '"Space Grotesk"', 'sans-serif'],
        arabic: ['"Cairo"', '"Space Grotesk"', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
