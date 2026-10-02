/**
 * Route loading state. Live captures read many APS endpoints, so a page can
 * take seconds; the skeleton keeps the shell steady meanwhile.
 */
function Bar({ className }: { className: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded bg-adsk-lightgray/60 ${className}`} />;
}

export default function Loading() {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <div className="mb-5 space-y-2 border-b border-adsk-lightgray pb-4">
        <Bar className="h-3 w-40" />
        <Bar className="h-6 w-80" />
        <Bar className="h-3 w-[28rem] max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="rounded-lg border border-adsk-lightgray bg-adsk-white px-4 py-3">
            <Bar className="h-2.5 w-20" />
            <Bar className="mt-2 h-6 w-12" />
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-lg border border-adsk-lightgray bg-adsk-white p-4">
        <Bar className="h-3 w-48" />
        <div className="mt-4 space-y-2.5">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <Bar key={index} className={`h-3 ${index % 2 === 0 ? "w-full" : "w-5/6"}`} />
          ))}
        </div>
      </div>
    </div>
  );
}
