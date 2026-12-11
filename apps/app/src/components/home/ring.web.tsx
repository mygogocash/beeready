import type { RingProps } from './ring.types';

/** Small progress ring (inline SVG, so no extra package). Decorative: the number is shown beside it. */
export function Ring({ value, size = 32, stroke = 4, color = '#F5B400', track = '#E6E8EF' }: RingProps) {
  const v = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden style={{ display: 'block', flexShrink: 0 }}>
      <circle cx={mid} cy={mid} r={r} fill="none" stroke={track} strokeWidth={stroke} />
      {v > 0 ? (
        <circle
          cx={mid}
          cy={mid}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * v} ${c}`}
          transform={`rotate(-90 ${mid} ${mid})`}
        />
      ) : null}
    </svg>
  );
}
