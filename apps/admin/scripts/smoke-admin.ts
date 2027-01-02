/**
 * Smoke test of a local preview or the deployed admin through Cloudflare Access.
 * It never submits a form or creates an account. Before the first
 * admin exists it checks the first-user form; after, that the first-user page and the dashboard send
 * visitors to the login. On every page: no error boundary, no browser error, no broken image, and
 * no request to another host (the account avatar is Payload's built-in icon, not Gravatar).
 *
 * The service token goes to the admin origin only, and never to a redirect: the browser never holds
 * it. Each browser request to the admin origin is sent from here, with the browser's cookies and the
 * token, without following redirects, and its response is handed back to the browser. A request to
 * any other origin is blocked before it is sent. Chromium follows a redirect without calling the
 * guard, so it never gets one: the guard checks each redirect's destination and either requests it
 * itself (a subresource) or stops the navigation there, and the smoke navigates to it (a page).
 */
import { chromium, type APIResponse, type Route } from '@playwright/test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const base = process.env.ADMIN_BASE_URL ?? 'https://beeready-admin-dev.myinternal.workers.dev'
const { hostname, origin } = new URL(base)
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)

async function readAccessHeaders(): Promise<Record<string, string>> {
  const accessFile = fileURLToPath(new URL('../.env.access-smoke', import.meta.url))
  let accessEnv: string
  try {
    accessEnv = await readFile(accessFile, 'utf8')
  } catch {
    throw new Error(`Access smoke credentials file is missing or unreadable: ${accessFile}`)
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
  assert.ok(clientId && clientSecret, `Access smoke credentials file must define CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET: ${accessFile}`)
  return { 'CF-Access-Client-Id': clientId, 'CF-Access-Client-Secret': clientSecret }
}

const accessHeaders = isLocal ? {} : await readAccessHeaders()
const screenshotDir = mkdtempSync(join(tmpdir(), 'beeready-admin-smoke-'))
const offOrigin = (url: string) => !url.startsWith('data:') && !url.startsWith('blob:') && new URL(url).origin !== origin
// Node-side request to the admin origin with the token; a redirect is returned, never followed.
const accessGet = (path: string) => fetch(new URL(path, origin), { headers: accessHeaders, redirect: 'manual' })
const redirectTarget = (response: APIResponse, from: string) => {
  const location = response.headers().location
  return response.status() >= 300 && response.status() < 400 && location ? new URL(location, from).href : undefined
}

const initProbe = await accessGet('/api/users/init')
assert.equal(initProbe.status, 200, '/api/users/init should return 200')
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
      // Destinations of page redirects the guard stopped, for the smoke to navigate to.
      const redirects: string[] = []
      page.on('request', request => { if (offOrigin(request.url())) elsewhere.push(request.url()) })
      await page.route('**/*', async (intercepted: Route) => {
        const request = intercepted.request()
        if (offOrigin(request.url())) return intercepted.abort('blockedbyclient')
        const headers = { ...request.headers(), ...accessHeaders }
        try {
          let url = request.url()
          let response = await intercepted.fetch({ headers, maxRedirects: 0 })
          // Each destination is checked before it is requested. Later hops are GETs: the smoke only loads pages.
          for (let next = redirectTarget(response, url), hop = 1; next; next = redirectTarget(response, url), hop++) {
            if (offOrigin(next)) {
              elsewhere.push(next)
              return await intercepted.abort('blockedbyclient')
            }
            if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
              redirects.push(next)
              return await intercepted.abort('aborted')
            }
            if (hop > 10) throw new Error(`${request.url()}: more than 10 redirects`)
            url = next
            response = await intercepted.fetch({ url, method: 'GET', headers, maxRedirects: 0 })
          }
          await intercepted.fulfill({ response })
        } catch {
          await intercepted.abort('failed').catch(() => {})
        }
      })
      let response: Awaited<ReturnType<typeof page.goto>> = null
      for (let url = `${base}${route}`, hop = 0; ; hop++) {
        assert.ok(hop <= 10, `${route}: more than 10 redirects`)
        redirects.length = 0
        response = await page.goto(url, { waitUntil: 'networkidle' }).catch((error: unknown): null => {
          if (redirects.length) return null
          assert.deepEqual(elsewhere, [], `${route} at ${viewport.width}x${viewport.height} requests to other hosts`)
          throw error
        })
        const next = redirects.shift()
        if (!next) break
        url = next
      }
      assert.equal(response?.status(), 200, `${route} should load at ${viewport.width}x${viewport.height}`)
      await page.locator('body').waitFor({ state: 'visible' })
      const bodyText = await page.locator('body').innerText()
      assert.doesNotMatch(bodyText, /Application error|ERROR\s+\d+|This page couldn't load|A server error occurred/i, `${route} must not show an error boundary`)
      const landed = new URL(page.url()).pathname
      const entryRoute = initialized ? '/admin/login' : '/admin/create-first-user'
      assert.equal(landed, entryRoute, `${route} should land on ${entryRoute} when signed out`)
      if (!initialized && route === '/admin/create-first-user') {
        await page.locator('input[type="email"]').waitFor({ state: 'visible' })
        const passwords = page.locator('input[type="password"]')
        assert.equal(await passwords.count(), 2, 'first-user page must show password and confirm-password fields')
        const roleFields = await page.locator('#field-role, label[for="field-role"]').count() + await page.getByText('Role', { exact: true }).count()
        assert.equal(roleFields, 0, 'first-user page must not offer a role: the first user is always an admin')
      }
      assert.deepEqual(elsewhere, [], `${route} at ${viewport.width}x${viewport.height} requests to other hosts`)
      assert.deepEqual(redirects, [], `${route} at ${viewport.width}x${viewport.height}: a later page redirect was stopped`)
      const broken = await page.locator('img').evaluateAll(images => (images as HTMLImageElement[]).filter(image => !image.complete || image.naturalWidth === 0).map(image => image.src || image.alt))
      assert.deepEqual(broken, [], `${route} at ${viewport.width}x${viewport.height} broken images`)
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
