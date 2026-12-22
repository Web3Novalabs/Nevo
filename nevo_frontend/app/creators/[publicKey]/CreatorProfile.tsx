'use client';

import React from 'react';
import { EmptyState } from '@/components/EmptyState';
import { WalletAddress } from '@/components/WalletAddress';
import { Pagination, PoolCard, Skeleton } from '@/components';
import { usePaginatedPools } from '@/hooks/usePaginatedPools';

export interface PublicProfile {
  publicKey: string;
  displayName: string | null;
  joinedAt: string;
  poolsCreated: number;
  totalRaised: string;
}

const POOLS_PER_PAGE = 6;

export function CreatorProfile({ profile }: { profile: PublicProfile }) {
  const { pools, totalPages, currentPage, setPage, loading, error } =
    usePaginatedPools({ creator: profile.publicKey, limit: POOLS_PER_PAGE });

  const memberSince = new Date(profile.joinedAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
  });

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <section
        aria-labelledby="creator-name"
        className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-6"
      >
        <h1
          id="creator-name"
          className="text-2xl font-bold tracking-tight sm:text-3xl"
        >
          {profile.displayName || 'Anonymous creator'}
        </h1>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Member since {memberSince}
        </p>
        <div className="mt-4">
          <WalletAddress address={profile.publicKey} truncate={false} />
        </div>
      </section>

      <section aria-labelledby="creator-pools-heading" className="mt-8">
        <h2 id="creator-pools-heading" className="mb-4 text-lg font-semibold">
          Pools
          <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">
            ({profile.poolsCreated})
          </span>
        </h2>

        {loading ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} variant="card" />
            ))}
          </div>
        ) : error ? (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        ) : pools.length === 0 ? (
          <EmptyState
            variant="compact"
            icon="pool"
            iconTone="muted"
            title="No pools yet"
            description="This creator has not started any pools."
          />
        ) : (
          <>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {pools.map((pool) => (
                <PoolCard key={pool.id} pool={pool} />
              ))}
            </div>
            {totalPages > 1 && (
              <Pagination
                className="mt-6"
                totalItems={totalPages * POOLS_PER_PAGE}
                itemsPerPage={POOLS_PER_PAGE}
                currentPage={currentPage}
                onPageChange={setPage}
              />
            )}
          </>
        )}
      </section>
    </main>
  );
}
