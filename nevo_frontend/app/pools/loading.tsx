import { Skeleton } from '@/components/Skeleton';

export default function PoolsLoading() {
  return (
    <main
      className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-6 py-10"
      aria-busy="true"
      aria-label="Loading pools"
    >
      <Skeleton className="mb-8 w-48" lines={2} />
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} variant="card" />
        ))}
      </div>
    </main>
  );
}
