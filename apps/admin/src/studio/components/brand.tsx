import { LOGO_COLOR } from './brand-logo'

/** The admin's mark: the real BeeReady logo and a small "แอดมิน" tag. */
export function Brand({ subtitle = 'แอดมิน' }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={LOGO_COLOR} alt="BeeReady" width={124} height={34} className="h-[34px] w-auto" />
      <span className="rounded-full border border-fu-line-strong px-2 text-[12px] font-medium leading-[18px] text-fu-muted">{subtitle}</span>
    </div>
  )
}
