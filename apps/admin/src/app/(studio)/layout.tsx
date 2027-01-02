import { GeistMono } from 'geist/font/mono'
import type { Metadata } from 'next'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'

import './studio.css'

/** Sarabun, the app's body font: the admin reads like the product it runs. */
const sarabun = localFont({
  src: [
    { path: '../../studio/fonts/Sarabun_400Regular.woff2', weight: '400', style: 'normal' },
    { path: '../../studio/fonts/Sarabun_500Medium.woff2', weight: '500', style: 'normal' },
    { path: '../../studio/fonts/Sarabun_700Bold.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-sarabun',
  display: 'swap',
})

export const metadata: Metadata = {
  title: { default: 'BeeReady แอดมิน', template: '%s · BeeReady แอดมิน' },
  description: 'ระบบหลังบ้านของ BeeReady',
  robots: { index: false, follow: false },
  icons: { icon: '/brand/logo-square.svg' },
}

export default function StudioRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th" data-system="loopo" className={`${sarabun.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh bg-fu-page font-fu text-[14px] leading-5 text-fu-body tabular-nums">{children}</body>
    </html>
  )
}
