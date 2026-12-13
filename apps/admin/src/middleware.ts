import { NextResponse, type NextRequest } from 'next/server.js'

import { accessRefusal } from './lib/access-gate'

/**
 * Second check of the Cloudflare Access token, inside Next (the Worker entry, worker.mjs, checks it
 * first, before static files). See src/lib/access-gate.ts.
 */
export async function middleware(request: NextRequest) {
  return (await accessRefusal(request.nextUrl, request.headers, process.env)) ?? NextResponse.next()
}

export const config = {
  // Every path: the admin serves nothing to the public.
  matcher: '/:path*',
}
