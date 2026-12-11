import { useFonts } from 'expo-font';

/**
 * Noto Sans Thai, regular + bold, under one family name ("NotoSansThai").
 * On web the app does not wait for fonts: text paints with the fallback stack, then swaps.
 *
 * The .ttf files are vendored in assets/fonts (OFL, from @expo-google-fonts/noto-sans-thai) because
 * Workers static assets answers paths containing "@" (/assets/__node_modules/@expo-google-fonts/…)
 * with a 307 redirect to the %40-encoded path, which cost an extra round trip per font.
 */
export function useAppFonts() {
  return useFonts([
    {
      fontFamily: 'NotoSansThai',
      fontDefinitions: [
        {
          path: require('../../assets/fonts/NotoSansThai_400Regular.ttf'),
          weight: 400,
          style: 'normal',
        },
        {
          path: require('../../assets/fonts/NotoSansThai_700Bold.ttf'),
          weight: 700,
          style: 'normal',
        },
      ],
    },
  ]);
}
