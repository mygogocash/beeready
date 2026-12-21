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
  | 'arrow-left'
  | 'arrow-right'
  | 'arrow-up-right'
  | 'chevron-down'
  | 'pencil'
  | 'plus'
  | 'mail'
  | 'home'
  | 'bookmark'
  | 'home-arch'
  | 'heart'
  | 'calendar-check'
  | 'google'
  | 'line'
  | 'apple';

export interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  /** Override: draw the shape filled with `color`. */
  filled?: boolean;
}
