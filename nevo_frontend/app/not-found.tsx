import { EmptyState } from '@/components/EmptyState';

export default function NotFound() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
      <EmptyState
        icon="not-found"
        iconTone="muted"
        title="Page not found"
        description="The page you are looking for does not exist or has been moved."
        action={{ label: 'Go Home', href: '/' }}
        secondaryAction={{
          label: 'Browse Pools',
          href: '/pools',
          variant: 'secondary',
        }}
      />
    </main>
  );
}
