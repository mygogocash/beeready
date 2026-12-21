import { type InputHTMLAttributes, type ReactNode, useId } from "react";
import { Icon, type IconName } from "./icons";
import { cx } from "./cx";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leadingIcon?: IconName;
  trailing?: ReactNode;
}

export function Input({ label, hint, error, leadingIcon, trailing, className, id, "aria-describedby": describedBy, ...rest }: InputProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const noteId = `${inputId}-note`;
  const note = error ?? hint;
  const described = [describedBy, note ? noteId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={inputId} className="text-[14px] font-medium text-fu-ink">
          {label}
        </label>
      )}
      <div
        className={cx(
          "flex h-9 items-center gap-2 rounded-fu-md border bg-fu-surface px-2.5 transition-[border-color,box-shadow] duration-150 focus-within:shadow-[0_0_0_3px_#d6effc]",
          error ? "border-fu-negative" : "border-fu-line-strong focus-within:border-fu-series-2",
        )}
      >
        {leadingIcon && <Icon name={leadingIcon} size={16} className="shrink-0 text-fu-muted" />}
        <input
          id={inputId}
          className="h-full w-full min-w-0 bg-transparent text-[14px] text-fu-ink outline-none placeholder:text-fu-faint"
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          {...rest}
        />
        {trailing}
      </div>
      {note && (
        <p id={noteId} className={cx("text-xs", error ? "text-fu-negative-text" : "text-fu-muted")}>
          {note}
        </p>
      )}
    </div>
  );
}
