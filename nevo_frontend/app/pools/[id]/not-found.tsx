import { EmptyState } from '@/components/EmptyState';

export default function PoolNotFound() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
      <EmptyState
        icon="not-found"
        iconTone="muted"
        title="This pool doesn't exist"
        description="It may have been removed, or the link may be wrong."
        action={{ label: 'Browse Pools', href: '/pools' }}
        secondaryAction={{ label: 'Go Home', href: '/', variant: 'secondary' }}
      />
    </main>
  );
}
