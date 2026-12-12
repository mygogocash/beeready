/**
 * Smoke test of the deployed admin, through Cloudflare Access with the service token in
 * .env.access-smoke (never printed). It never submits a form or creates an account. Before the first
 * admin exists it checks the first-user form; after, that the first-user page and the dashboard send
 * visitors to the login. On every page: no error boundary, no browser error, no broken image, and
 * no request to another host (the account avatar is Payload's built-in icon, not Gravatar).
 *
 * The service token goes to the admin origin only, and never to a redirect: the browser never holds
 * it. Each browser request to the admin origin is sent from here with the token, without following
 * redirects, and its response is handed back to the browser. A redirect is handed back only once
 * every hop of its chain has been checked to stay on the admin origin. Access answers with its
 * host-only CF_Authorization cookie, which authenticates the redirects the browser follows itself and
 * which the browser sends to no other host. A request to any other origin is blocked before it is sent.
 */
import { chromium, type Route } from '@playwright/test'
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const base = process.env.ADMIN_BASE_URL ?? 'https://beeready-admin-dev.myinternal.workers.dev'
const accessFile = resolve(fileURLToPath(new URL('../.env.access-smoke', import.meta.url)))
let accessEnv: string
try {
  accessEnv = await readFile(accessFile, 'utf8')
} catch {
  throw new Error(`Access smoke credentials file is missing or unreadable: ${resolve(accessFile)}`)
}
const parsed = Object.fromEntries(accessEnv.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => {
  const separator = line.indexOf('=')
  if (separator < 0) return ['', '']
  const key = line.slice(0, separator).trim()
  const value = line.slice(separator + 1).trim().replace(/^(['"])(.*)\1$/, '$2')
  return [key, value]
}))
const clientId = parsed.CF_ACCESS_CLIENT_ID
const clientSecret = parsed.CF_ACCESS_CLIENT_SECRET
assert.ok(clientId && clientSecret, `Access smoke credentials file must define CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET: ${resolve(accessFile)}`)
const accessHeaders = { 'CF-Access-Client-Id': clientId, 'CF-Access-Client-Secret': clientSecret }
const screenshotDir = resolve('/tmp/beeready-admin-smoke')
await mkdir(screenshotDir, { recursive: true })
const origin = new URL(base).origin
const offOrigin = (url: string) => !url.startsWith('data:') && !url.startsWith('blob:') && new URL(url).origin !== origin
// Node-side request to the admin origin with the token; a redirect is returned, never followed.
const accessGet = (path: string) => fetch(new URL(path, origin), { headers: accessHeaders, redirect: 'manual' })
// Chromium follows a redirect without calling the route guard, so before a redirect is handed to it,
// every hop is checked from here: the chain is followed with the token on each same-origin hop, and
// the first destination on another origin is returned. The smoke only loads pages, hence GET.
async function redirectExit(from: string, status: number, location: string | undefined): Promise<string | undefined> {
  for (let hop = 1; status >= 300 && status < 400 && location; hop++) {
    const next = new URL(location, from).href
    if (offOrigin(next)) return next
    if (hop > 10) return `${next} (more than 10 redirects)`
    const response = await fetch(next, { headers: accessHeaders, redirect: 'manual' })
    await response.body?.cancel()
    from = next
    status = response.status
    location = response.headers.get('location') ?? undefined
  }
  return undefined
}

const initProbe = await accessGet('/api/users/init')
assert.equal(initProbe.status, 200, 'Access-authenticated init endpoint should return 200')
const initProbeBody = await initProbe.json() as { initialized?: boolean }
assert.equal(typeof initProbeBody.initialized, 'boolean', '/api/users/init should say whether the first admin exists')
const initialized = initProbeBody.initialized as boolean
console.log(`state: ${initialized ? 'the first admin exists' : 'no user yet'}`)

const browser = await chromium.launch({ headless: true })
try {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    for (const route of ['/admin/login', '/admin/create-first-user', '/admin']) {
      // No extraHTTPHeaders: they would go to every host and every redirect. A service worker could
      // bypass the guard below, so none is allowed.
      const page = await browser.newPage({ viewport, serviceWorkers: 'block' })
      const clientErrors: string[] = []
      const elsewhere: string[] = []
      page.on('pageerror', error => clientErrors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') clientErrors.push(message.text()) })
      // A second net: the guard cannot see a request the browser makes for a redirect.
      page.on('request', request => { if (offOrigin(request.url())) elsewhere.push(request.url()) })
      await page.route('**/*', async (intercepted: Route) => {
        const request = intercepted.request()
        if (offOrigin(request.url())) return intercepted.abort('blockedbyclient')
        try {
          const response = await intercepted.fetch({ headers: { ...request.headers(), ...accessHeaders }, maxRedirects: 0 })
          const exit = await redirectExit(request.url(), response.status(), response.headers().location)
          if (exit) {
            elsewhere.push(exit)
            return await intercepted.abort('blockedbyclient')
          }
          await intercepted.fulfill({ response })
        } catch {
          await intercepted.abort('failed').catch(() => {})
        }
      })
      const response = await page.goto(`${base}${route}`, { waitUntil: 'networkidle' }).catch((error: unknown) => {
        assert.deepEqual(elsewhere, [], `${route} at ${viewport.width}x${viewport.height} requests to other hosts`)
        throw error
      })
      assert.equal(response?.status(), 200, `${route} should load at ${viewport.width}x${viewport.height}`)
      await page.locator('body').waitFor({ state: 'visible' })
      const bodyText = await page.locator('body').innerText()
      assert.doesNotMatch(bodyText, /Application error|ERROR\s+\d+|This page couldn't load|A server error occurred/i, `${route} must not show an error boundary`)
      const landed = new URL(page.url()).pathname
      if (route === '/admin' || (route === '/admin/create-first-user' && initialized)) {
        assert.equal(landed, '/admin/login', `${route} should send a visitor who is not signed in to the login`)
      } else if (route === '/admin/create-first-user') {
        await page.locator('input[type="email"]').waitFor({ state: 'visible' })
        const passwords = page.locator('input[type="password"]')
        assert.equal(await passwords.count(), 2, 'first-user page must show password and confirm-password fields')
        const roleFields = await page.locator('#field-role, label[for="field-role"]').count() + await page.getByText('Role', { exact: true }).count()
        assert.equal(roleFields, 0, 'first-user page must not offer a role: the first user is always an admin')
      }
      const broken = await page.locator('img').evaluateAll(images => (images as HTMLImageElement[]).filter(image => !image.complete || image.naturalWidth === 0).map(image => image.src || image.alt))
      assert.deepEqual(broken, [], `${route} at ${viewport.width}x${viewport.height} broken images`)
      assert.deepEqual(elsewhere, [], `${route} at ${viewport.width}x${viewport.height} requests to other hosts`)
      const shot = join(screenshotDir, `${viewport.width}x${viewport.height}-${route.split('/').at(-1)}.png`)
      await page.screenshot({ path: shot, fullPage: true })
      assert.deepEqual(clientErrors, [], `${route} at ${viewport.width}x${viewport.height} browser errors: ${clientErrors.join('; ')}`)
      console.log(`PASS ${route} at ${viewport.width}x${viewport.height} (${landed}): no broken image, nothing from other hosts; screenshot ${shot}`)
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await page.close()
    }
  }

  const init = await accessGet('/api/users/init')
  assert.equal(init.status, 200, '/api/users/init should return 200')
  const initBody = await init.json() as { initialized?: boolean }
  assert.equal(initBody.initialized, initialized, 'the smoke must not change whether a user exists')
  const exportResponse = await accessGet('/api/export')
  assert.equal(exportResponse.status, 401, '/api/export must require a Payload login')
  console.log(`PASS /api/users/init: initialized=${initialized}`)
  console.log('PASS /api/export: unauthenticated Payload request returned 401')
  const initAfterExport = await accessGet('/api/users/init')
  assert.equal(initAfterExport.status, 200, '/api/users/init should still work after /api/export')
  assert.deepEqual(await initAfterExport.json(), { initialized }, 'export must not disrupt the shared Payload adapter')
  console.log(`PASS /api/users/init after /api/export: initialized=${initialized}`)
} finally {
  await browser.close()
}
