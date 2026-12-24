import fs from 'fs'
import path from 'path'
import { sqliteD1Adapter } from '@payloadcms/db-d1-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import { CloudflareContext, getCloudflareContext } from '@opennextjs/cloudflare'
import { GetPlatformProxyOptions } from 'wrangler'
import { r2Storage } from '@payloadcms/storage-r2'
import { PHASE_PRODUCTION_BUILD } from 'next/constants.js'

import { auth } from './auth'
import { collections } from './collections'
import { Users } from './collections/Users'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const realpath = (value: string) => (fs.existsSync(value) ? fs.realpathSync(value) : undefined)

const isCLI = process.argv.some((value) => realpath(value)?.endsWith(path.join('payload', 'bin.js')))
const isProduction = process.env.NODE_ENV === 'production'
const isBuild = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD
if (isProduction && !isBuild && !isCLI && (typeof process.env.PAYLOAD_SECRET !== 'string' || process.env.PAYLOAD_SECRET.trim().length < 32)) {
  throw new Error('PAYLOAD_SECRET must be set to at least 32 characters in production.')
}

const createLog =
  (level: string, fn: typeof console.log) => (objOrMsg: object | string, msg?: string) => {
    if (typeof objOrMsg === 'string') {
      fn(JSON.stringify({ level, msg: objOrMsg }))
    } else {
      fn(JSON.stringify({ level, ...objOrMsg, msg: msg ?? (objOrMsg as { msg?: string }).msg }))
    }
  }

const cloudflareLogger = {
  level: process.env.PAYLOAD_LOG_LEVEL || 'info',
  trace: createLog('trace', console.debug),
  debug: createLog('debug', console.debug),
  info: createLog('info', console.log),
  warn: createLog('warn', console.warn),
  error: createLog('error', console.error),
  fatal: createLog('fatal', console.error),
  silent: () => {},
} as any // Use PayloadLogger type when it's exported

const cloudflare =
  isCLI || isBuild || !isProduction
    ? await getCloudflareContextFromWrangler()
    : await getCloudflareContext({ async: true })

const serverURL = process.env.ADMIN_ORIGIN || (isProduction ? 'https://beeready-admin-dev.myinternal.workers.dev' : undefined)

export default buildConfig({
  ...(serverURL ? { serverURL, csrf: [serverURL] } : {}),
  upload: { limits: { fileSize: 5 * 1024 * 1024 } },
  admin: {
    // Payload's built-in account icon (an inline SVG). The default, 'gravatar', loads
    // www.gravatar.com/avatar/<md5 of the email>: a third-party request that sends a hash of each
    // user's email, and a broken image wherever Gravatar is unreachable (it is blocked by the DNS on
    // the owner's network, so the dashboard showed Payload's alt text "yas").
    avatar: 'default',
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  auth,
  collections,
  editor: lexicalEditor(),
  graphQL: { disable: true },
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: sqliteD1Adapter({ binding: cloudflare.env.D1 }),
  logger: isProduction ? cloudflareLogger : undefined,
  plugins: [
    r2Storage({
      bucket: cloudflare.env.R2,
      collections: { media: true },
    }),
  ],
})

// Adapted from https://github.com/opennextjs/opennextjs-cloudflare/blob/d00b3a13e42e65aad76fba41774815726422cc39/packages/cloudflare/src/api/cloudflare-context.ts#L328C36-L328C46
function getCloudflareContextFromWrangler(): Promise<CloudflareContext> {
  return import(/* webpackIgnore: true */ `${'__wrangler'.replaceAll('_', '')}`).then(
    ({ getPlatformProxy }) =>
      getPlatformProxy({
        environment: process.env.CLOUDFLARE_ENV,
        // Next evaluates route modules at build time. Only the production Payload CLI uses remote bindings.
        remoteBindings: isCLI && isProduction,
      } satisfies GetPlatformProxyOptions),
  )
}
