import { Icon } from '@/studio/ui/icons'

/** The studio's mark: Loopo's accent tile with BeeReady's name. */
export function Brand({ subtitle = 'Studio' }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex size-7 items-center justify-center rounded-fu-sm text-white shadow-fu-button [background:var(--fu-accent-grad)]">
        <Icon name="layers" size={15} />
      </span>
      <span className="text-[15px] font-medium tracking-[-0.02em] text-fu-ink">
        BeeReady <span className="text-fu-muted">{subtitle}</span>
      </span>
    </div>
  )
}
