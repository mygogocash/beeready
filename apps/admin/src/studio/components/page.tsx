import type { ReactNode } from 'react'

import { cx } from '@/studio/ui/cx'
import { Icon, type IconName } from '@/studio/ui/icons'

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-medium tracking-[-0.03em] text-fu-ink">{title}</h1>
        {description && <p className="mt-1 text-sm text-fu-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Card({ title, action, className, children }: { title?: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx('rounded-fu-lg border border-fu-line bg-fu-surface p-4 shadow-fu-card', className)}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-[15px] font-medium tracking-[-0.01em] text-fu-ink">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

/** Loopo's KPI card, without a trend: the studio shows only numbers it actually has. */
export function StatCard({ label, value, icon, note, tone }: { label: string; value: number | string; icon: IconName; note?: string; tone?: 'accent' | 'warning' | 'negative' }) {
  return (
    <div className="flex flex-col gap-3 rounded-fu-lg border border-fu-line bg-fu-surface p-3 shadow-fu-card">
      <div className="flex items-center gap-2 px-1 text-[13px] font-medium text-fu-body">
        <span
          className={cx(
            'flex size-6 items-center justify-center rounded-fu-xs',
            tone === 'accent' ? 'bg-fu-accent-soft text-fu-accent-text' : tone === 'warning' ? 'bg-fu-warning-soft text-fu-warning-text' : tone === 'negative' ? 'bg-fu-negative-soft text-fu-negative-text' : 'bg-fu-hover text-fu-muted',
          )}
        >
          <Icon name={icon} size={15} />
        </span>
        {label}
      </div>
      <div className="flex flex-col gap-1 rounded-fu-sm bg-fu-inset p-3 shadow-[0_0_1px_rgb(0_0_0/0.25)]">
        <span className="text-2xl font-medium tracking-[-0.02em] tabular-nums text-fu-ink">{typeof value === 'number' ? value.toLocaleString() : value}</span>
        {note && <span className="text-[11px] text-fu-muted">{note}</span>}
      </div>
    </div>
  )
}

export function Notice({ tone = 'neutral', children }: { tone?: 'neutral' | 'negative' | 'positive' | 'warning'; children: ReactNode }) {
  const tones = {
    neutral: 'bg-fu-sunken text-fu-body border-fu-line',
    negative: 'bg-fu-negative-soft text-fu-negative-text border-transparent',
    positive: 'bg-fu-positive-soft text-fu-positive-text border-transparent',
    warning: 'bg-fu-warning-soft text-fu-warning-text border-transparent',
  }
  return (
    <p role={tone === 'negative' ? 'alert' : 'status'} className={cx('rounded-fu-sm border px-3 py-2 text-[13px]', tones[tone])}>
      {children}
    </p>
  )
}

/** Table frame in Loopo's data-table style; rows are passed in as <tr> elements. */
export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="w-full overflow-hidden rounded-fu-lg border border-fu-line bg-fu-surface">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-[13px]">
          <thead className="bg-fu-sunken text-[11px] font-medium uppercase tracking-[0.04em] text-fu-muted">
            <tr>
              {head.map((h, i) => (
                <th key={i} className={cx('py-2.5 font-medium', i === 0 ? 'pl-4' : '', i === head.length - 1 ? 'pr-4' : '')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      {empty}
    </div>
  )
}
