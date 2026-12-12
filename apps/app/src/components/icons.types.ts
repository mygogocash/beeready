export type IconName =
  | 'flame'
  | 'target'
  | 'calendar'
  | 'flag'
  | 'close'
  | 'check'
  | 'clock'
  | 'grid'
  | 'book'
  | 'dumbbell'
  | 'trophy'
  | 'user'
  | 'bulb'
  | 'share'
  | 'lock'
  | 'star'
  | 'chevron-right'
  | 'chevron-left'
  | 'path'
  | 'sparkle'
  | 'copy'
  | 'refresh'
  | 'bolt'
  | 'play'
  | 'info'
  | 'download'
  | 'trash'
  | 'phone'
  | 'external'
  | 'google';

export interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  /** Override: draw the shape filled with `color`. */
  filled?: boolean;
}
