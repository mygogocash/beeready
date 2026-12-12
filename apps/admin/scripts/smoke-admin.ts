import { chromium } from '@playwright/test'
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

const initProbe = await fetch(`${base}/api/users/init`, { headers: accessHeaders, redirect: 'manual' })
assert.equal(initProbe.status, 200, 'Access-authenticated init endpoint should return 200')
const initProbeBody = await initProbe.json() as { initialized?: boolean }
assert.equal(typeof initProbeBody.initialized, 'boolean', '/api/users/init must report initialized as a boolean')
// Before the first admin exists, the first-run screen must offer the first-user form. After the
// owner has created it, that screen must send visitors to the login form instead. The smoke never
// submits a form and never creates an account, in either state.
const initialized = initProbeBody.initialized as boolean
console.log(`Admin ${initialized ? 'has its first admin user' : 'has no user yet (first-run screen)'}: initialized=${initialized}`)

const browser = await chromium.launch({ headless: true })
try {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    for (const route of ['/admin/login', '/admin/create-first-user']) {
      const page = await browser.newPage({ viewport, extraHTTPHeaders: accessHeaders })
      const clientErrors: string[] = []
      page.on('pageerror', error => clientErrors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') clientErrors.push(message.text()) })
      const response = await page.goto(`${base}${route}`, { waitUntil: 'networkidle' })
      assert.equal(response?.status(), 200, `${route} should load at ${viewport.width}x${viewport.height}`)
      await page.locator('body').waitFor({ state: 'visible' })
      const bodyText = await page.locator('body').innerText()
      assert.doesNotMatch(bodyText, /Application error|ERROR\s+\d+|This page couldn't load|A server error occurred/i, `${route} must not show an error boundary`)
      if (route === '/admin/create-first-user' && initialized) {
        await page.waitForURL(url => url.pathname === '/admin/login')
        await page.locator('input[type="email"]').waitFor({ state: 'visible' })
        assert.equal(await page.locator('input[type="password"]').count(), 1, 'once an admin exists, create-first-user must lead to the login form, not the first-user form')
      } else if (route === '/admin/create-first-user') {
        await page.locator('input[type="email"]').waitFor({ state: 'visible' })
        const passwords = page.locator('input[type="password"]')
        assert.equal(await passwords.count(), 2, 'first-user page must show password and confirm-password fields')
        const roleFields = await page.locator('#field-role, label[for="field-role"]').count() + await page.getByText('Role', { exact: true }).count()
        assert.equal(roleFields, 0, 'first-user page must not offer a role: the first user is always an admin')
      }
      await page.screenshot({ path: join(screenshotDir, `${viewport.width}x${viewport.height}-${route.split('/').at(-1)}.png`), fullPage: true })
      assert.deepEqual(clientErrors, [], `${route} at ${viewport.width}x${viewport.height} browser errors: ${clientErrors.join('; ')}`)
      console.log(`PASS ${route} at ${viewport.width}x${viewport.height}; screenshot ${join(screenshotDir, `${viewport.width}x${viewport.height}-${route.split('/').at(-1)}.png`)}`)
      await page.close()
    }
  }

  const api = await browser.newPage({ extraHTTPHeaders: accessHeaders })
  const init = await api.request.get(`${base}/api/users/init`)
  assert.equal(init.status(), 200, '/api/users/init should return 200')
  const initBody = await init.json() as { initialized?: boolean }
  assert.equal(initBody.initialized, initialized, '/api/users/init must not change during the smoke')
  const exportResponse = await api.request.get(`${base}/api/export`)
  assert.equal(exportResponse.status(), 401, '/api/export must require a Payload login')
  console.log(`PASS /api/users/init: initialized=${initialized}`)
  console.log('PASS /api/export: unauthenticated Payload request returned 401')
  const initAfterExport = await api.request.get(`${base}/api/users/init`)
  assert.equal(initAfterExport.status(), 200, '/api/users/init should still work after /api/export')
  assert.deepEqual(await initAfterExport.json(), { initialized }, 'export must not disrupt the shared Payload adapter')
  console.log(`PASS /api/users/init after /api/export: initialized=${initialized}`)
  await api.close()
} finally {
  await browser.close()
}
