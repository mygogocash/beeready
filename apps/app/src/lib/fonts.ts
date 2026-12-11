import { useFonts } from 'expo-font';

/**
 * Noto Sans Thai, regular + bold, under one family name ("NotoSansThai").
 * On web the app does not wait for fonts: text paints with the fallback stack, then swaps.
 */
export function useAppFonts() {
  return useFonts([
    {
      fontFamily: 'NotoSansThai',
      fontDefinitions: [
        {
          path: require('@expo-google-fonts/noto-sans-thai/400Regular/NotoSansThai_400Regular.ttf'),
          weight: 400,
          style: 'normal',
        },
        {
          path: require('@expo-google-fonts/noto-sans-thai/700Bold/NotoSansThai_700Bold.ttf'),
          weight: 700,
          style: 'normal',
        },
      ],
    },
  ]);
}
