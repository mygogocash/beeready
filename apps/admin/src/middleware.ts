import { NextResponse, type NextRequest } from 'next/server.js'

import { accessConfig, accessToken, verifyAccessToken } from './lib/cloudflare-access'

/**
 * Every request must carry a valid Cloudflare Access token when the Worker has the Access vars
 * (CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD in wrangler.jsonc). Local development has no Access in
 * front of it: `next dev` has no vars, and a local preview (which does) is reached on a loopback
 * host, which Cloudflare never routes to the deployed Worker.
 */
export async function middleware(request: NextRequest) {
  const config = accessConfig(process.env)
  if (!config || isLoopback(request.nextUrl.hostname)) return NextResponse.next()
  if (await verifyAccessToken(accessToken(request.headers), config)) return NextResponse.next()
  return new NextResponse('Sign in through Cloudflare Access to use the BeeReady admin.', {
    status: 403,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })
}

const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1'

export const config = {
  // Every path, static files included: the admin serves nothing to the public.
  matcher: '/:path*',
}
