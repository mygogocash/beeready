/**
 * Creates the first user for real, on a LOCAL copy of the admin: the built OpenNext Worker
 * (.open-next, from `bunx opennextjs-cloudflare build`) under `wrangler dev`, with a throwaway D1
 * in a temp directory that the real migrations build. The Wrangler config it writes has only local
 * bindings (no account, no "remote"), so nothing here can reach the deployed admin or its D1.
 *
 * Two fresh instances:
 * 1. POST /api/users/first-register, then GET /api/users/me with the returned token;
 * 2. the /admin/create-first-user form in headless Chromium, which must land signed in on /admin,
 *    where the account avatar is Payload's built-in icon, no image is broken, and the browser
 *    requests nothing outside the local admin (no Gravatar).
 * Each must leave exactly one user, an admin, signed in, whose stored password hash uses the 100,000
 * PBKDF2 iterations the deployed Workers runtime accepts (local workerd accepts any count, so a
 * successful sign-up alone does not prove the deployed one works; see src/auth.ts).
 *
 *   bunx opennextjs-cloudflare build && bun run smoke:first-user:local
 */
import { chromium } from '@playwright/test'
import { type ChildProcess, spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { sqliteD1Adapter } from '@payloadcms/db-d1-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { type Migration, buildConfig, getPayload } from 'payload'
import { getPlatformProxy } from 'wrangler'

import { auth } from '../src/auth'
import { collections } from '../src/collections'
import { migrations } from '../src/migrations'

const ADMIN = resolve(fileURLToPath(new URL('..', import.meta.url)))
const EMAIL = 'first-admin@example.test'
const PASSWORD = `local-${randomBytes(9).toString('hex')}`
const SCREENSHOTS = '/tmp/beeready-admin-smoke'

const freePort = () =>
  new Promise<number>((done, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => done(port))
    })
  })

function writeConfig(dir: string) {
  const config = join(dir, 'wrangler.json')
  writeFileSync(
    config,
    JSON.stringify({
      name: 'beeready-admin-local-smoke',
      main: join(ADMIN, '.open-next/worker.js'),
      compatibility_date: '2026-12-01',
      compatibility_flags: ['nodejs_compat', 'disable_nodejs_console_module'],
      assets: { directory: join(ADMIN, '.open-next/assets'), binding: 'ASSETS' },
      d1_databases: [{ binding: 'D1', database_name: 'local-smoke', database_id: 'local-smoke' }],
      r2_buckets: [{ binding: 'R2', bucket_name: 'local-smoke' }],
    }),
  )
  return config
}

/** One throwaway D1 built by the same migrations as the deployed one; each instance gets a copy. */
let template: string | undefined
async function migratedTemplate() {
  if (template) return template
  const dir = mkdtempSync(join(tmpdir(), 'beeready-admin-first-user-template-'))
  const proxy = await getPlatformProxy<{ D1: D1Database }>({ configPath: writeConfig(dir), persist: { path: join(dir, 'state/v3') }, remoteBindings: false })
  const payload = await getPayload({
    config: buildConfig({ admin: { user: 'users' }, auth, collections, editor: lexicalEditor(), secret: 'migrate-only', db: sqliteD1Adapter({ binding: proxy.env.D1, push: false }), telemetry: false }),
  })
  await payload.db.migrate({ migrations: migrations as unknown as Migration[] })
  await payload.destroy()
  await proxy.dispose()
  template = dir
  return dir
}

async function startInstance(label: string) {
  if (!existsSync(join(ADMIN, '.open-next/worker.js'))) throw new Error('Build first: bunx opennextjs-cloudflare build')
  const dir = mkdtempSync(join(tmpdir(), `beeready-admin-first-user-${label}-`))
  cpSync(join(await migratedTemplate(), 'state'), join(dir, 'state'), { recursive: true })
  const config = writeConfig(dir)

  const port = await freePort()
  const logs: string[] = []
  const child: ChildProcess = spawn(
    'bunx',
    ['wrangler', 'dev', '--config', config, '--port', String(port), '--ip', '127.0.0.1', '--persist-to', join(dir, 'state'), '--var', `PAYLOAD_SECRET:${randomBytes(32).toString('hex')}`, '--show-interactive-dev-session=false'],
    { cwd: ADMIN, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  child.stdout?.on('data', (b) => logs.push(String(b)))
  child.stderr?.on('data', (b) => logs.push(String(b)))
  const url = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 120_000
  for (;;) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited:\n${logs.join('')}`)
    const ok = await fetch(`${url}/api/users/init`).then((r) => r.ok, () => false)
    if (ok) break
    if (Date.now() > deadline) throw new Error(`wrangler dev did not start:\n${logs.join('')}`)
    await new Promise((r) => setTimeout(r, 1000))
  }
  let stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true
    if (child.exitCode === null) {
      const exited = new Promise((r) => child.once('exit', r))
      child.kill('SIGTERM')
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
    }
  }
  /** Stops the instance and reads its users straight from the D1 it wrote. */
  const storedUsers = async () => {
    await stop()
    const proxy = await getPlatformProxy<{ D1: D1Database }>({ configPath: config, persist: { path: join(dir, 'state/v3') }, remoteBindings: false })
    try {
      return (await proxy.env.D1.prepare('select email, role, hash from users').all<{ email: string; role: string; hash: string }>()).results
    } finally {
      await proxy.dispose()
    }
  }
  const cleanup = async () => {
    await stop()
    rmSync(dir, { recursive: true, force: true })
  }
  return { url, logs, storedUsers, cleanup }
}

/** Exactly one user, the admin, hashed with the iteration count the Workers runtime accepts. */
async function assertStoredAdmin(instance: Awaited<ReturnType<typeof startInstance>>) {
  const users = await instance.storedUsers()
  assert.deepEqual(users.map((u) => [u.email, u.role]), [[EMAIL, 'admin']], 'the database holds exactly one user, the admin')
  assert.match(users[0].hash, /^pbkdf2-sha256-100k-v1:/, 'the password hash uses 100,000 PBKDF2 iterations, the most the Workers runtime allows')
}

async function init(url: string) {
  return ((await (await fetch(`${url}/api/users/init`)).json()) as { initialized?: boolean }).initialized
}

async function apiFlow() {
  const instance = await startInstance('api')
  try {
    assert.equal(await init(instance.url), false, 'a fresh local admin has no user')
    const res = await fetch(`${instance.url}/api/users/first-register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD, 'confirm-password': PASSWORD, name: 'First Admin', role: 'editor' }),
    })
    const text = await res.text()
    assert.equal(res.status, 200, `POST /api/users/first-register returned ${res.status}: ${text.slice(0, 500)}\n${instance.logs.join('').slice(-4000)}`)
    const body = JSON.parse(text) as { token?: string; user?: { email?: string; role?: string } }
    assert.equal(body.user?.email, EMAIL)
    assert.equal(body.user?.role, 'admin', 'the first user is an admin even when the request says editor')
    assert.equal(body.token, undefined, 'token is omitted from JSON body (removeTokenFromResponses: true)')
    const setCookie = res.headers.get('set-cookie') ?? ''
    assert.match(setCookie, /^payload-token=[^;]+;/, 'first-register sets an auth cookie')
    assert.match(setCookie, /HttpOnly/i)
    assert.match(setCookie, /SameSite=Strict/i)
    const me = (await (await fetch(`${instance.url}/api/users/me`, { headers: { Cookie: setCookie.split(';')[0] } })).json()) as { user?: { role?: string } }
    assert.equal(me.user?.role, 'admin', 'the cookie from first-register is a signed-in admin session')
    assert.equal(await init(instance.url), true)
    const again = await fetch(`${instance.url}/api/users/first-register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'second@example.test', password: PASSWORD, 'confirm-password': PASSWORD }),
    })
    assert.equal(again.status, 403, 'a second first-register is refused')
    await assertStoredAdmin(instance)
    console.log('PASS local POST /api/users/first-register: admin created and signed in, hashed with 100k iterations; a second one is refused')
  } finally {
    await instance.cleanup()
  }
}

async function formFlow() {
  const instance = await startInstance('form')
  const browser = await chromium.launch({ headless: true })
  try {
    assert.equal(await init(instance.url), false, 'a fresh local admin has no user')
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    const elsewhere: string[] = []
    page.on('request', (r) => {
      if (new URL(r.url()).origin !== instance.url && !r.url().startsWith('data:')) elsewhere.push(r.url())
    })
    await page.goto(`${instance.url}/admin/create-first-user`, { waitUntil: 'networkidle' })
    await page.locator('input[type="email"]').fill(EMAIL)
    const passwords = page.locator('input[type="password"]')
    await passwords.nth(0).fill(PASSWORD)
    await passwords.nth(1).fill(PASSWORD)
    await page.locator('#field-name').fill('First Admin')
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/users/first-register') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Create' }).click(),
    ])
    const text = await response.text()
    assert.equal(response.status(), 200, `form POST returned ${response.status()}: ${text.slice(0, 500)}\n${instance.logs.join('').slice(-4000)}`)
    await page.waitForURL((u) => u.pathname === '/admin' || u.pathname === '/admin/', { timeout: 30_000 })
    await page.waitForLoadState('networkidle')
    await page.locator('a.app-header__account svg.graphic-account').waitFor({ state: 'visible' })
    assert.equal(await page.locator('a.app-header__account img').count(), 0, 'the account avatar is the built-in icon, not an image')
    const broken = await page.locator('img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src || i.alt))
    assert.deepEqual(broken, [], 'no broken image on the dashboard')
    assert.deepEqual(elsewhere, [], 'the admin loads nothing from other hosts')
    mkdirSync(SCREENSHOTS, { recursive: true })
    await page.screenshot({ path: join(SCREENSHOTS, 'local-first-user-after-create.png'), fullPage: true })
    const me = (await (await page.request.get(`${instance.url}/api/users/me`)).json()) as { user?: { email?: string; role?: string } }
    assert.deepEqual([me.user?.email, me.user?.role], [EMAIL, 'admin'], 'the browser is signed in as the new admin')
    assert.equal(await init(instance.url), true)
    assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`)
    await browser.close()
    await assertStoredAdmin(instance)
    console.log('PASS local /admin/create-first-user form: admin created, signed in, landed on /admin, hashed with 100k iterations; built-in avatar, no broken image, no third-party request')
  } finally {
    await browser.close()
    await instance.cleanup()
  }
}

try {
  await apiFlow()
  await formFlow()
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  if (template) rmSync(template, { recursive: true, force: true })
  // getPlatformProxy and wrangler keep handles open.
  process.exit()
}
