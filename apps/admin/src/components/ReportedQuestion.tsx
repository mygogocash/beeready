import Link from 'next/link'
import type { DefaultCellComponentProps } from 'payload'

export function ReportedQuestion({ cellData }: DefaultCellComponentProps) {
  const id = typeof cellData === 'object' ? cellData?.id : cellData
  return id == null ? '—' : <Link href={`/admin/collections/questions/${id}`}>เปิดข้อสอบ</Link>
}
