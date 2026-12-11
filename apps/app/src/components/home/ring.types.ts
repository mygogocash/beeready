export interface RingProps {
  /** Progress, 0..1. */
  value: number;
  /** Pixel size of the square drawing. */
  size?: number;
  /** Stroke width in pixels. */
  stroke?: number;
  color?: string;
  track?: string;
}
