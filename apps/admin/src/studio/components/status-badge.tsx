import { STATUS_LABEL, STATUS_TONE, type Status } from '@/studio/questions'
import { Badge } from '@/studio/ui/badge'

export function StatusBadge({ status }: { status: Status }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{STATUS_LABEL[status] ?? status}</Badge>
}
