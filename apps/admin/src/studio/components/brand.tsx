import { LOGO_COLOR } from './brand-logo'

/** The studio's mark: the real BeeReady logo, with the studio name beside it. */
export function Brand({ subtitle = 'Studio' }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={LOGO_COLOR} alt="BeeReady" width={110} height={30} className="h-[30px] w-auto" />
      <span className="text-[15px] font-medium tracking-[-0.02em] text-fu-muted">{subtitle}</span>
    </div>
  )
}
