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

/**
 * The ครูผู้ช่วย app's fonts (final style "Honey & Cocoa"): Space Grotesk for headings and numbers
 * with Sarabun for Thai (the heading stack falls back to Sarabun for Thai glyphs), Sarabun for body
 * text. Regular, medium and bold faces, vendored like Noto Sans Thai above (OFL, from
 * @expo-google-fonts). Loaded by the /kru layout only, so the ก.พ. pages never download them.
 */
export function useKruFonts() {
  return useFonts([
    {
      fontFamily: 'SpaceGrotesk',
      fontDefinitions: [
        { path: require('../../assets/fonts/SpaceGrotesk_400Regular.ttf'), weight: 400, style: 'normal' },
        { path: require('../../assets/fonts/SpaceGrotesk_500Medium.ttf'), weight: 500, style: 'normal' },
        { path: require('../../assets/fonts/SpaceGrotesk_700Bold.ttf'), weight: 700, style: 'normal' },
      ],
    },
    {
      fontFamily: 'Sarabun',
      fontDefinitions: [
        { path: require('../../assets/fonts/Sarabun_400Regular.ttf'), weight: 400, style: 'normal' },
        { path: require('../../assets/fonts/Sarabun_500Medium.ttf'), weight: 500, style: 'normal' },
        { path: require('../../assets/fonts/Sarabun_700Bold.ttf'), weight: 700, style: 'normal' },
      ],
    },
  ]);
}
