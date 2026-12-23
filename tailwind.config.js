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
        display: ['"Unbounded"', '"Plus Jakarta Sans"', 'sans-serif'],
        arabic: ['"Cairo"', '"Plus Jakarta Sans"', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
