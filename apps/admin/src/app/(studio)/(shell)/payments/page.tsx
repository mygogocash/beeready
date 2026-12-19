import { listPromptPayReviews } from '@/lib/promptpay-queue'
import { requireStaff } from '@/studio/server'
import { Notice, PageHeader } from '@/studio/components/page'
import { PromptPayQueue } from '@/studio/components/promptpay-queue'

export const metadata = { title: 'Payments' }

/** PromptPay slips waiting for manual admin review. */
export default async function PaymentsPage() {
  await requireStaff('admin')
  const feed = await listPromptPayReviews(process.env as Record<string, string | undefined>)
  return (
    <>
      <PageHeader
        title="Payments"
        description="PromptPay slips awaiting manual review. Approve to activate the learner's pass, or reject with a reason."
      />
      {feed.state === 'off' && (
        <Notice tone="warning">
          Not configured. Set SETTINGS_WRITE_TOKEN and SETTINGS_PUSH_URL (or REPORTS_FEED_URL) on this Worker to connect the PromptPay review queue.
        </Notice>
      )}
      {feed.state === 'error' && <Notice tone="negative">Could not load payment reviews: {feed.message}</Notice>}
      {feed.state === 'ok' && <PromptPayQueue orders={feed.orders} />}
    </>
  )
}
