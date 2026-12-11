/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        honey: { 50: '#FFF9E8', 100: '#FFF1C7', 400: '#F5B700', 500: '#E0A200', 700: '#8A6400' },
        ink: { 900: '#1D1B16', 700: '#4A463D', 500: '#7A7466' },
        line: '#06C755',
      },
      fontFamily: {
        // Loaded with expo-font useFonts() under one family name with 400 and 700 faces.
        thai: ['NotoSansThai'],
      },
    },
  },
  plugins: [],
};
