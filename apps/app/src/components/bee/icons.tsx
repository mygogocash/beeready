import { Icon, type IconName } from '@/components/icons';

/** The kit's icons: the app's own stroke icons (components/icons), named for the designs. */
type P = { size?: number; color?: string };
const make = (name: IconName) =>
  function BeeIcon({ size = 20, color = '#2B1A10' }: P) {
    return <Icon name={name} size={size} color={color} />;
  };

export const ArrowLeft = make('arrow-left');
export const ArrowRight = make('arrow-right');
export const ArrowUpRight = make('arrow-up-right');
export const ChevronDown = make('chevron-down');
export const Close = make('close');
export const Flag = make('flag');
export const Pencil = make('pencil');
export const Plus = make('plus');
export const Check = make('check');
export const Download = make('download');
export { Icon };
