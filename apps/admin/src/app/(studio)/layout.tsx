import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import { LOGO_SQUARE } from '@/studio/components/brand-logo'

import './studio.css'

export const metadata: Metadata = {
  title: { default: 'BeeReady Studio', template: '%s · BeeReady Studio' },
  description: 'Content admin for BeeReady.',
  robots: { index: false, follow: false },
  icons: { icon: LOGO_SQUARE },
}

/** Applies the saved light or dark theme before the first paint, so the page does not flash. */
const themeScript = `try{if(localStorage.getItem('studio-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}`

export default function StudioRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-system="loopo" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh bg-fu-page font-fu text-fu-body">{children}</body>
    </html>
  )
}
