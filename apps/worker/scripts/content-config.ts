import config from '../cloudflare.config'
import { fileURLToPath } from 'node:url'

export const workerRoot = fileURLToPath(new URL('../', import.meta.url))

export async function contentConfig(mode?: string) {
  const evaluate = config as unknown as (context: { mode?: string }) => Promise<{
    accountId: string
    worker: { env: { CONTENT?: { name?: string } } }
  }>
  const { accountId, worker } = await evaluate({ mode })
  const bucket = worker.env.CONTENT?.name
  if (!bucket) throw new Error('No CONTENT binding in the app Worker configuration')
  return { accountId, bucket }
}
