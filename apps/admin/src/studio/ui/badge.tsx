import type { HTMLAttributes } from "react";
import { cx } from "./cx";

type Tone = "neutral" | "accent" | "positive" | "negative" | "warning";

const tones: Record<Tone, string> = {
  neutral: "bg-fu-sunken text-fu-muted",
  accent: "bg-fu-accent-soft text-fu-accent-text border-[color-mix(in_srgb,var(--fu-accent)_18%,transparent)]",
  positive: "bg-fu-positive-soft text-fu-positive-text border-[color-mix(in_srgb,var(--fu-positive)_18%,transparent)]",
  negative: "bg-fu-negative-soft text-fu-negative-text border-[color-mix(in_srgb,var(--fu-negative)_18%,transparent)]",
  warning: "bg-fu-warning-soft text-fu-warning-text border-[color-mix(in_srgb,var(--fu-warning)_20%,transparent)]",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
}

/** Status pill. No leading dot by design — use an icon if a glyph is needed. */
export function Badge({ tone = "neutral", className, ...rest }: BadgeProps) {
  return (
    <span
      className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-transparent px-2 py-0.5 text-[12px] font-medium leading-4", tones[tone], className)}
      {...rest}
    />
  );
}
