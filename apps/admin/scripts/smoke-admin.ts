import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'

const base = process.env.ADMIN_BASE_URL ?? 'https://beeready-admin-dev.myinternal.workers.dev'
const accessHeaders: Record<string, string> = {}
if (process.env.CLOUDFLARE_ACCESS_CLIENT_ID && process.env.CLOUDFLARE_ACCESS_CLIENT_SECRET) {
  accessHeaders['CF-Access-Client-Id'] = process.env.CLOUDFLARE_ACCESS_CLIENT_ID
  accessHeaders['CF-Access-Client-Secret'] = process.env.CLOUDFLARE_ACCESS_CLIENT_SECRET
}
const initProbe = await fetch(`${base}/api/users/init`, { headers: accessHeaders, redirect: 'manual' })
if (initProbe.status === 302 && initProbe.headers.get('location')?.includes('cloudflareaccess.com')) {
  throw new Error('Dev Worker is behind Cloudflare Access; set service-token environment variables for an authenticated smoke run.')
}
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ extraHTTPHeaders: accessHeaders })
  const clientErrors: string[] = []
  page.on('pageerror', error => clientErrors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') clientErrors.push(message.text()) })
  const response = await page.goto(`${base}/admin`, { waitUntil: 'networkidle' })
  assert.equal(response?.status(), 200, 'admin page should load')
  await page.waitForURL('**/admin/create-first-user', { timeout: 15_000 })
  await page.locator('input[type="email"]').waitFor({ state: 'visible' })
  await page.locator('input[type="password"]').first().waitFor({ state: 'visible' })
  assert.deepEqual(clientErrors, [], `browser errors: ${clientErrors.join('; ')}`)

  const init = await page.request.get(`${base}/api/users/init`)
  assert.equal(init.status(), 200, 'init endpoint should load')
  const initBody = await init.json() as { initialized?: boolean }
  assert.equal(initBody.initialized, false, 'first admin user must not exist yet')

  const exportResponse = await page.request.get(`${base}/api/export`)
  assert.equal(exportResponse.status(), 401, 'export endpoint must require authentication')

  console.log(`PASS admin first-run form: ${page.url()}`)
  console.log('PASS /api/users/init: initialized=false')
  console.log('PASS /api/export: unauthenticated request returned 401')
} finally {
  await browser.close()
}
