import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

type Variant = "primary" | "accent" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  leading?: ReactNode;
  trailing?: ReactNode;
}

const base =
  "br-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-fu-md font-medium disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-series-2";

const variants: Record<Variant, string> = {
  primary: "bg-fu-accent text-white hover:bg-[#3a2216]",
  accent: "bg-fu-accent text-white hover:bg-[#3a2216]",
  secondary: "border border-fu-line-strong bg-fu-surface text-fu-ink hover:bg-fu-hover",
  ghost: "text-fu-body hover:bg-fu-hover",
  danger: "border border-[#f1c4c6] bg-fu-surface text-fu-negative-text hover:bg-fu-negative-soft",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-[14px]",
  md: "h-9 px-3.5 text-[14px]",
  lg: "h-11 px-5 text-[15px]",
};

export function Button({ variant = "primary", size = "md", leading, trailing, className, children, ...rest }: ButtonProps) {
  return (
    <button className={cx(base, variants[variant], sizes[size], className)} {...rest}>
      {leading}
      {children}
      {trailing}
    </button>
  );
}
