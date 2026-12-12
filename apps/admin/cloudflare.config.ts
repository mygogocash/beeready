import { bindings, defineConfig } from 'cf/config'
const accountId = '187ab61ed9dbc6e616cb23e6b95aa8f1'
export default defineConfig((ctx) => {
 if (ctx.mode && ctx.mode !== 'dev' && ctx.mode !== 'development') throw new Error('Only dev mode is configured for BeeReady admin')
 return { accountId, worker: { name: 'beeready-admin-dev', compatibilityDate: '2026-12-01', compatibilityFlags: ['nodejs_compat','disable_nodejs_console_module'], entrypoint: './.open-next/worker.js', workersDev: true, assets: { htmlHandling: 'auto-trailing-slash' }, env: { D1: bindings.d1({ name: 'beeready-admin-dev' }), R2: bindings.r2({ name: 'beeready-admin-dev' }), CONTENT_DEV: bindings.r2({ name: 'beeready-content-dev' }), CONTENT_STAGING: bindings.r2({ name: 'beeready-content-staging' }), ASSETS: bindings.assets(), PAYLOAD_SECRET: bindings.secret() } } }
})
