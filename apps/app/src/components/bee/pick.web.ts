/**
 * Web variant: returns the SVG asset (native WebP twin lives in pick.ts).
 * Both files export identical signatures.
 */
export function pick<T>(svg: T, _raster: T): T {
  return svg;
}
