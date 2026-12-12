import { bindings, defineConfig, triggers } from 'cf/config'
const accountId = '187ab61ed9dbc6e616cb23e6b95aa8f1'

export default defineConfig(({ mode }) => {
  if (mode && !['dev', 'development', 'staging'].includes(mode)) {
    throw new Error('Use dev or staging mode for BeeReady admin')
  }
  const stage = mode === 'staging' ? 'staging' : 'dev'
  const name = `beeready-admin-${stage}`
  const queue = `beeready-question-reports-${stage}`
  return {
    accountId,
    worker: {
      name,
      compatibilityDate: '2026-12-01',
      compatibilityFlags: ['nodejs_compat', 'disable_nodejs_console_module'],
      entrypoint: './worker.js',
      workersDev: true,
      assets: { htmlHandling: 'auto-trailing-slash' },
      env: {
        D1: bindings.d1({ name }),
        R2: bindings.r2({ name }),
        ASSETS: bindings.assets(),
        PAYLOAD_SECRET: bindings.secret(),
        QUESTION_REPORTS_QUEUE_NAME: bindings.text(queue),
      },
      triggers: [triggers.queue({ name: queue, maxBatchSize: 10, maxRetries: 5, retryDelay: 60, deadLetterQueue: `${queue}-dlq` })],
    },
  }
})
