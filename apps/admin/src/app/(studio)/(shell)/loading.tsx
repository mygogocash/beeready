export default function ShellLoading() {
  return (
    <div aria-busy="true" aria-label="กำลังโหลด" className="animate-pulse">
      <div className="mb-6 flex items-start gap-4 border-b border-fu-line pb-5">
        <div className="size-10 shrink-0 rounded-fu-lg bg-fu-sunken" />
        <div className="flex-1 space-y-2">
          <div className="h-7 w-40 rounded-fu-md bg-fu-sunken" />
          <div className="h-4 w-72 max-w-full rounded-fu-md bg-fu-sunken" />
        </div>
      </div>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[84px] rounded-fu-xl border border-fu-line bg-fu-surface px-5 py-4">
            <div className="h-4 w-24 rounded bg-fu-sunken" />
            <div className="mt-2 h-6 w-20 rounded bg-fu-sunken" />
          </div>
        ))}
      </div>
      <div className="rounded-fu-xl border border-fu-line bg-fu-surface p-5">
        <div className="mb-4 h-5 w-36 rounded bg-fu-sunken" />
        <div className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-10 rounded-fu-md bg-fu-sunken" />
          ))}
        </div>
      </div>
    </div>
  )
}
