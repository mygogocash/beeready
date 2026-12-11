/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  // 'class': the app is light-only. With the default 'media', NativeWind throws "Cannot manually set
  // color scheme" in dev when something sets the scheme, and Expo's error overlay blocks taps.
  darkMode: 'class',
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        // Primary: deep navy. Accent: honey/amber. Background: warm off-white.
        navy: {
          50: '#EEF1F8',
          100: '#DCE2F0',
          200: '#B8C3DE',
          300: '#8494C2',
          500: '#33447A',
          600: '#24335F',
          700: '#1B2852',
          800: '#14224A',
          900: '#0C1633',
        },
        honey: {
          50: '#FFF8E6',
          100: '#FFEFC4',
          200: '#FFE08C',
          300: '#FFD152',
          400: '#F5B400',
          500: '#DB9D00',
          600: '#B37F00',
          700: '#7A5600',
        },
        cream: '#FBF7EF',
        ink: { 900: '#141A2E', 700: '#3C4460', 500: '#687089', 300: '#A6ACBF', 100: '#E6E8EF' },
        ok: { 50: '#E6F5EE', 100: '#C8EBDA', 500: '#12805C', 700: '#0B5E43' },
        bad: { 50: '#FCEDED', 100: '#F8D3D3', 500: '#D64545', 700: '#A12F2F' },
        line: '#06C755',
      },
      fontFamily: {
        // Loaded with expo-font useFonts() under one family name with 400 and 700 faces.
        thai: ['NotoSansThai'],
      },
      // Thai needs room for tone marks and vowels above and below: line-height about 1.6-1.65.
      // React Native line heights are absolute, so every size carries its own.
      fontSize: {
        xs: ['12px', '20px'],
        sm: ['14px', '23px'],
        base: ['16px', '26px'],
        lg: ['18px', '29px'],
        xl: ['20px', '32px'],
        '2xl': ['24px', '38px'],
        '3xl': ['30px', '46px'],
        '4xl': ['36px', '54px'],
      },
    },
  },
  plugins: [],
};
