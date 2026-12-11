export type BeeMood = 'happy' | 'cheer' | 'think' | 'sad';

export interface BeeProps {
  mood?: BeeMood;
  /** Pixel size of the square drawing. */
  size?: number;
}
