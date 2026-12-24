import { NextResponse, type NextRequest } from 'next/server.js'

import { ACCESS_VERIFIED_HEADER, accessRefusal, isAccessVerifiedByWorker } from './lib/access-gate'

/**
 * Second check of the Cloudflare Access token, inside Next (the Worker entry, worker.mjs, checks it
 * first, before static files). Skips redundant JWT/JWKS verification only when worker.mjs stamped
 * the per-isolate random token in the same isolate, and always strips that header downstream.
 */
export async function middleware(request: NextRequest) {
  if (isAccessVerifiedByWorker(request.headers)) {
    const headers = new Headers(request.headers)
    headers.delete(ACCESS_VERIFIED_HEADER)
    return NextResponse.next({ request: { headers } })
  }
  const refusal = await accessRefusal(request.nextUrl, request.headers, process.env)
  if (refusal) return refusal
  if (request.headers.has(ACCESS_VERIFIED_HEADER)) {
    const headers = new Headers(request.headers)
    headers.delete(ACCESS_VERIFIED_HEADER)
    return NextResponse.next({ request: { headers } })
  }
  return NextResponse.next()
}

export const config = {
  // Every path: the admin serves nothing to the public.
  matcher: '/:path*',
}
