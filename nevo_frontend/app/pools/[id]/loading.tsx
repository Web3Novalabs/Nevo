import { Skeleton } from '@/components/Skeleton';

export default function PoolDetailLoading() {
  return (
    <main
      className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10"
      aria-busy="true"
      aria-label="Loading pool details"
    >
      <Skeleton className="mb-6 w-32" lines={1} />
      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-6">
          <Skeleton variant="image" height="14rem" className="rounded-2xl" />
          <Skeleton lines={4} />
        </div>
        <Skeleton variant="image" height="16rem" className="rounded-2xl" />
      </div>
    </main>
  );
}
