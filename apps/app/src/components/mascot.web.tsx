import type { BeeProps } from './mascot.types';

/**
 * "Bee", BeeReady's mascot: an original drawing (round honey body, two navy bands, soft wings,
 * curled antennae). Inline SVG on web, so no image request and no react-native-svg in the bundle.
 */
export function Bee({ mood = 'happy', size = 72 }: BeeProps) {
  const navy = '#14224A';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role="img"
      aria-label="ผึ้งน้อย BeeReady"
      style={{ display: 'block', flexShrink: 0, overflow: 'visible' }}
    >
      <defs>
        <clipPath id="bee-body">
          <ellipse cx="60" cy="70" rx="35" ry="31" />
        </clipPath>
      </defs>
      {/* wings */}
      <g fill="#E3EEFF" stroke={navy} strokeWidth="3" strokeLinejoin="round">
        <path d="M44 46 C26 20 6 30 14 46 C20 58 36 56 44 50 Z" />
        <path d="M76 46 C94 20 114 30 106 46 C100 58 84 56 76 50 Z" />
      </g>
      {/* antennae */}
      <g fill="none" stroke={navy} strokeWidth="3" strokeLinecap="round">
        <path d="M50 42 C46 30 38 26 34 18" />
        <path d="M70 42 C74 30 82 26 86 18" />
      </g>
      <circle cx="33" cy="16" r="5.5" fill="#F5B400" stroke={navy} strokeWidth="3" />
      <circle cx="87" cy="16" r="5.5" fill="#F5B400" stroke={navy} strokeWidth="3" />
      {/* body with bands */}
      <ellipse cx="60" cy="70" rx="35" ry="31" fill="#F5B400" />
      <g clipPath="url(#bee-body)" fill={navy}>
        <rect x="20" y="84" width="80" height="7" rx="3" />
        <rect x="20" y="96" width="80" height="7" rx="3" />
      </g>
      <ellipse cx="60" cy="70" rx="35" ry="31" fill="none" stroke={navy} strokeWidth="3" />
      {/* face */}
      <ellipse cx="41" cy="72" rx="5" ry="3" fill="#FF8F6B" opacity="0.55" />
      <ellipse cx="79" cy="72" rx="5" ry="3" fill="#FF8F6B" opacity="0.55" />
      <Eyes mood={mood} navy={navy} />
      <Mouth mood={mood} navy={navy} />
      {mood === 'think' ? (
        <g fill={navy}>
          <circle cx="98" cy="62" r="2.5" />
          <circle cx="105" cy="54" r="3.5" />
        </g>
      ) : null}
      {mood === 'cheer' ? (
        <g fill="#F5B400" stroke={navy} strokeWidth="2" strokeLinejoin="round">
          <path d="M104 74 l3 6 6 1 -4.5 4.5 1 6 -5.5 -3 -5.5 3 1 -6 -4.5 -4.5 6 -1 z" />
        </g>
      ) : null}
    </svg>
  );
}

function Eyes({ mood, navy }: { mood: NonNullable<BeeProps['mood']>; navy: string }) {
  if (mood === 'cheer') {
    return (
      <g fill="none" stroke={navy} strokeWidth="3.5" strokeLinecap="round">
        <path d="M44 62 Q49 55 54 62" />
        <path d="M66 62 Q71 55 76 62" />
      </g>
    );
  }
  const lookUp = mood === 'think' ? -2 : 0;
  return (
    <g>
      <circle cx="49" cy={61 + lookUp} r="6" fill={navy} />
      <circle cx="71" cy={61 + lookUp} r="6" fill={navy} />
      <circle cx="51" cy={59 + lookUp} r="2" fill="#fff" />
      <circle cx="73" cy={59 + lookUp} r="2" fill="#fff" />
      {mood === 'sad' ? (
        <g stroke={navy} strokeWidth="2.5" strokeLinecap="round">
          <path d="M42 52 L52 50" />
          <path d="M78 52 L68 50" />
        </g>
      ) : null}
    </g>
  );
}

function Mouth({ mood, navy }: { mood: NonNullable<BeeProps['mood']>; navy: string }) {
  switch (mood) {
    case 'cheer':
      return <path d="M50 71 Q60 86 70 71 Z" fill={navy} stroke={navy} strokeWidth="2.5" strokeLinejoin="round" />;
    case 'think':
      return <path d="M54 76 Q60 74 66 76" fill="none" stroke={navy} strokeWidth="3" strokeLinecap="round" />;
    case 'sad':
      return <path d="M52 79 Q60 72 68 79" fill="none" stroke={navy} strokeWidth="3" strokeLinecap="round" />;
    default:
      return <path d="M51 72 Q60 81 69 72" fill="none" stroke={navy} strokeWidth="3" strokeLinecap="round" />;
  }
}
