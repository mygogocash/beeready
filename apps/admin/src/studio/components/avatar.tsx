/** The learner's avatar: the app's own art on their colour (falls back to the bee). */
const KNOWN = new Set([
  'bee', 'bee-dizzy', 'bee-flex', 'bee-goodbye', 'bee-hold-pencil', 'bee-lightbulb', 'bee-read-book', 'bee-thumbs-up', 'bee-try-again',
  'bee-write-notebook', 'flower-daisy', 'flower-sunflower', 'prop-apple', 'prop-graduation-cap', 'prop-honey-jar-closed', 'prop-lightbulb',
  'reward-star', 'reward-trophy',
])

export function LearnerAvatar({ id, color, size = 32 }: { id?: string | null; color?: string | null; size?: number }) {
  const art = id && KNOWN.has(id) ? id : 'bee'
  const bg = color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#FBE3A1'
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ width: size, height: size, background: bg }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/avatars/${art}.webp`} alt="" width={Math.round(size * 0.86)} height={Math.round(size * 0.86)} />
    </span>
  )
}
