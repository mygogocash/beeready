/**
 * Web font hooks: on web, `global.css` declares `@font-face` rules with `font-display: swap`
 * pointing to subsetted WOFF2 files under `/fonts/`, so pages never need `expo-font` to bundle
 * or download the full `.ttf` files from `assets/fonts/`. Native iOS/Android keep `fonts.ts`.
 */
const WEB_FONTS_READY: [boolean, Error | null] = [true, null];

export function useAppFonts(): [boolean, Error | null] {
  return WEB_FONTS_READY;
}

export function useKruFonts(): [boolean, Error | null] {
  return WEB_FONTS_READY;
}
