import { type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes, useId } from 'react'

import { cx } from '@/studio/ui/cx'
import { Icon } from '@/studio/ui/icons'

/** A native <select> in Loopo's select style: works in plain GET forms and server-rendered filters. */
export function NativeSelect({ label, options, className, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label?: string; options: { value: string; label: string }[] }) {
  const select = (
    <span className="relative inline-flex">
      <select
        className={cx(
          'h-9 w-full appearance-none rounded-fu-sm border border-fu-line-strong bg-fu-surface pl-2.5 pr-8 text-[13px] font-medium text-fu-ink transition-colors hover:bg-fu-hover focus-visible:border-fu-accent focus-visible:outline-none disabled:opacity-60',
          className,
        )}
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevron-down" size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-fu-muted" />
    </span>
  )
  if (!label) return select
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium text-fu-ink">{label}</span>
      {select}
    </label>
  )
}

export function TextArea({ label, hint, error, className, inputClassName, 'aria-describedby': describedBy, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: ReactNode; error?: string; inputClassName?: string }) {
  const noteId = useId()
  const note = error ?? hint
  return (
    <label className={cx('flex flex-col gap-1.5', className)}>
      <span className="text-[13px] font-medium text-fu-ink">{label}</span>
      <textarea
        className={cx(
          'min-h-20 w-full rounded-fu-sm border bg-fu-surface px-2.5 py-2 text-sm leading-relaxed text-fu-ink outline-none transition-[border-color,box-shadow] placeholder:text-fu-faint focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--fu-accent)_14%,transparent)] disabled:bg-fu-sunken disabled:text-fu-body',
          error ? 'border-fu-negative' : 'border-fu-line-strong focus:border-fu-accent',
          inputClassName,
        )}
        aria-invalid={error ? true : undefined}
        aria-describedby={[describedBy, note ? noteId : null].filter(Boolean).join(' ') || undefined}
        {...rest}
      />
      {note && (
        <span id={noteId} className={cx('text-xs', error ? 'text-fu-negative-text' : 'text-fu-muted')}>
          {note}
        </span>
      )}
    </label>
  )
}
