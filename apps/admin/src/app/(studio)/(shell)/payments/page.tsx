import { listPromptPayReviews } from '@/lib/promptpay-queue'
import { requireStaff } from '@/studio/server'
import { Notice, PageHeader } from '@/studio/components/page'
import { PromptPayQueue } from '@/studio/components/promptpay-queue'

export const metadata = { title: 'ตรวจสลิป' }

/** PromptPay slips waiting for manual admin review. */
export default async function PaymentsPage() {
  await requireStaff('admin')
  const feed = await listPromptPayReviews(process.env as Record<string, string | undefined>)
  return (
    <>
      <PageHeader
        icon="receipt"
        title="ตรวจสลิป"
        description="ระบบตรวจสลิปพร้อมเพย์ให้ก่อน สลิปที่ระบบตรวจเองไม่ได้มารอที่นี่ อนุมัติแล้วผู้เรียนได้สิทธิ์ทันที"
      />
      {feed.state === 'off' && (
        <Notice tone="warning">
          ยังไม่ได้เชื่อมกับแอป ตั้งค่า SETTINGS_WRITE_TOKEN และ SETTINGS_PUSH_URL (หรือ REPORTS_FEED_URL) ของแอดมินก่อน
        </Notice>
      )}
      {feed.state === 'error' && <Notice tone="negative">โหลดสลิปไม่ได้: {feed.message}</Notice>}
      {feed.state === 'ok' && <PromptPayQueue orders={feed.orders} />}
    </>
  )
}
