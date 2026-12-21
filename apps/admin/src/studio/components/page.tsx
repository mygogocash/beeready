import type { ReactNode } from 'react'

import { cx } from '@/studio/ui/cx'
import { Icon, type IconName } from '@/studio/ui/icons'

/** Page header: icon tile, H1, a one-line rule under it, actions on the right. */
export function PageHeader({ title, description, actions, icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; icon?: IconName }) {
  return (
    <div className="mb-6 flex flex-wrap items-start gap-4 border-b border-fu-line pb-5">
      {icon && (
        <span className="flex size-10 shrink-0 items-center justify-center rounded-fu-lg bg-fu-accent-soft text-fu-accent">
          <Icon name={icon} size={20} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="text-[26px] font-bold leading-9 text-fu-ink">{title}</h1>
        {description && <p className="mt-0.5 text-[14px] text-fu-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** A card with a title, an optional count pill and a one-line description. */
export function Card({
  title,
  count,
  description,
  action,
  className,
  flush,
  children,
}: {
  title?: ReactNode
  count?: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
  flush?: boolean
  children: ReactNode
}) {
  return (
    <section className={cx('rounded-fu-xl border border-fu-line bg-fu-surface', flush ? 'overflow-hidden' : 'p-5', className)}>
      {(title || action) && (
        <div className={cx('flex flex-wrap items-start justify-between gap-3', flush ? 'px-5 pt-5' : '', description ? 'mb-1' : 'mb-4')}>
          <div className="flex items-center gap-2">
            {title && <h2 className="text-[16px] font-bold leading-6 text-fu-ink">{title}</h2>}
            {count !== undefined && <span className="rounded-full bg-fu-sunken px-2 text-[12px] leading-5 text-fu-muted">{count}</span>}
          </div>
          {action}
        </div>
      )}
      {description && <p className={cx('mb-4 text-[14px] text-fu-muted', flush ? 'px-5' : '')}>{description}</p>}
      {children}
    </section>
  )
}

const SWATCH = { accent: 'bg-fu-accent', warning: 'bg-fu-warning', negative: 'bg-fu-negative', positive: 'bg-fu-positive', honey: 'bg-fu-honey', neutral: 'bg-[#c9bfb6]' }

/** Summary tile: colour swatch, label, big number with its unit and one short note. */
export function StatCard({
  label,
  value,
  unit,
  note,
  tone = 'neutral',
  on,
}: {
  label: string
  value: number | string
  unit?: string
  note?: string
  tone?: keyof typeof SWATCH
  on?: boolean
  icon?: IconName
}) {
  return (
    <div className={cx('flex gap-3 rounded-fu-xl border bg-fu-surface px-5 py-4', on ? 'border-fu-accent ring-1 ring-fu-accent' : 'border-fu-line')}>
      <span className={cx('mt-[5px] size-2.5 shrink-0 rounded-[3px]', SWATCH[tone])} />
      <div className="min-w-0">
        <div className="text-[14px] text-fu-muted">{label}</div>
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <b className="text-[20px] font-bold leading-7 text-fu-ink">{typeof value === 'number' ? value.toLocaleString('en-US') : value}</b>
          {unit && <span className="text-fu-muted">{unit}</span>}
          {note && <i className="text-[12px] not-italic leading-4 text-fu-faint">{note}</i>}
        </div>
      </div>
    </div>
  )
}

/** A row of summary tiles that rise in one after another. */
export function Tiles({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  const c = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-2 xl:grid-cols-4' }[cols]
  return <div className={cx('br-tiles mb-5 grid grid-cols-1 gap-3', c)}>{children}</div>
}

export function Notice({ tone = 'neutral', children }: { tone?: 'neutral' | 'negative' | 'positive' | 'warning'; children: ReactNode }) {
  const tones = {
    neutral: 'bg-[#fffbf4] text-[#7a3e00] border-[#f3ddbf]',
    negative: 'bg-fu-negative-soft text-fu-negative-text border-transparent',
    positive: 'bg-fu-positive-soft text-fu-positive-text border-transparent',
    warning: 'bg-fu-warning-soft text-fu-warning-text border-transparent',
  }
  return (
    <p role={tone === 'negative' ? 'alert' : 'status'} className={cx('rounded-fu-md border px-3 py-2 text-[14px]', tones[tone])}>
      {children}
    </p>
  )
}

/** Table frame: plain header row, 52px rows, rows rise in on load. Rows are passed in as <tr> elements. */
export function Table({ head, children, empty, bare }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode; bare?: boolean }) {
  return (
    <div className={cx('w-full overflow-hidden bg-fu-surface', bare ? 'border-t border-fu-line' : 'rounded-fu-lg border border-fu-line')}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-[14px] [&_td]:py-3 [&_tbody_tr]:border-t [&_tbody_tr]:border-fu-line [&_tbody_tr:hover]:bg-[#fbf8f6]">
          <thead className="bg-fu-sunken text-[12px] text-fu-muted">
            <tr>
              {head.map((h, i) => (
                <th key={i} className={cx('py-2.5 font-normal', i === 0 ? 'pl-5' : 'pl-2', i === head.length - 1 ? 'pr-5' : '')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="br-rows [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_td+td]:pl-2">{children}</tbody>
        </table>
      </div>
      {empty}
    </div>
  )
}
