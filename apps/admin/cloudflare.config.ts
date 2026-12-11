import { bindings, defineConfig } from 'cf/config'
import * as entrypoint from './.open-next/worker.js' with { type: 'cf-worker' }
const accountId = '187ab61ed9dbc6e616cb23e6b95aa8f1'
export default defineConfig((ctx) => {
 if (ctx.mode !== 'dev') throw new Error('Only dev mode is configured for BeeReady admin')
 return { accountId, worker: { name: 'beeready-admin-dev', compatibilityDate: '2026-12-01', compatibilityFlags: ['nodejs_compat','disable_nodejs_console_module'], entrypoint, workersDev: true, assets: { directory: './.open-next/assets', binding: 'ASSETS' }, env: { D1: bindings.d1({ name: 'beeready-admin-dev' }), R2: bindings.r2({ name: 'beeready-admin-dev' }), PAYLOAD_SECRET: bindings.secret() } } }
})
