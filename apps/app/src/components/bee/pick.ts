import { Platform } from 'react-native';

/**
 * Picks the sharp SVG on the web and the WebP elsewhere: React Native's Image draws SVG in a browser
 * (as an <img>) but not on iOS or Android. Both files sit side by side in assets/.
 */
export function pick<T>(svg: T, raster: T): T {
  return Platform.OS === 'web' ? svg : raster;
}
