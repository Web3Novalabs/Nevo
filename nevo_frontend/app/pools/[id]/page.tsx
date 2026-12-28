'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { notFound, useParams, useRouter } from 'next/navigation';
import { DonateModal } from '@/components/DonateModal';
import { EmptyState } from '@/components/EmptyState';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { WalletAddress } from '@/components/WalletAddress';
import { CopyButton } from '@/components/CopyButton';
import { toast } from '@/components/Toast';
import { usePoolsStore } from '@/src/store/poolsStore';
import type { Pool } from '@/src/store/poolsStore';
import { useWalletStore } from '@/src/store/walletStore';
import { signTransaction } from '@/lib/stellar';
import { parseApiError, reportError } from '@/lib/errors';
import {
  closePool,
  submitSignedXdr,
  withdrawPool,
  fetchPoolComments,
  createPoolComment,
  updatePoolComment,
  deletePoolComment,
  reportPoolComment,
} from '@/lib/api-client';
import { contractService } from '@/lib/contract-service';
import {
  applicationDeadlineMs,
  estimateLedgerTimeMs,
  formatDeadlineDate,
  formatTimeUntil,
} from '@/lib/deadlines';

// Testnet XLM native contract address (same as api-client)
const TESTNET_XLM_CONTRACT =
  'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

type WithdrawStep = 'idle' | 'creating' | 'signing' | 'submitting';

interface TimelineEvent {
  id: string;
  label: string;
  date: string;
  amount?: number;
}

interface Contributor {
  address: string;
  amount: number;
  donatedAt: string;
}

// ── Comments ────────────────────────────────────────────────────────────────

interface Comment {
  id: string;
  poolId: string;
  authorAddress: string;
  text: string;
  createdAt: string;
  updatedAt?: string;
  hiddenAt?: string | null;
  parentId: string | null;
  replies: Comment[];
  /** Deleted top-level comment kept as a placeholder for its live replies. */
  deleted?: boolean;
}

interface ApiComment {
  id: string;
  poolId: string;
  authorWallet: string | null;
  text: string | null;
  parentId: string | null;
  createdAt: string;
  updatedAt?: string | null;
  deletedAt?: string | null;
  deleted?: boolean;
  hiddenAt?: string | null;
  replies?: ApiComment[];
}

function mapApiComment(raw: ApiComment): Comment {
  return {
    id: String(raw.id),
    poolId: String(raw.poolId),
    authorAddress: raw.authorWallet ?? '',
    text: raw.text ?? '',
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt ?? undefined,
    hiddenAt: raw.hiddenAt ?? null,
    parentId: raw.parentId ?? null,
    replies: (raw.replies ?? []).map(mapApiComment),
    deleted: raw.deleted === true || raw.deletedAt != null,
  };
}

function mapApiComments(raw: ApiComment[]): Comment[] {
  return raw.map(mapApiComment);
}

function PoolDetailPageContent() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { publicKey, initialize } = useWalletStore();
  const {
    currentPool: pool,
    poolLoading: loading,
    poolNotFound,
    fetchPool,
  } = usePoolsStore();
  const [contributors, setContributors] = useState<Contributor[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [donateOpen, setDonateOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [withdrawStep, setWithdrawStep] = useState<WithdrawStep>('idle');
  const [refundDeadlineMs, setRefundDeadlineMs] = useState<number | null>(
    null
  );
  const [now] = useState(() => Date.now());

  const handleWithdraw = async () => {
    if (!pool || !publicKey) return;
    try {
      setWithdrawStep('creating');
      const { unsignedXdr } = await withdrawPool(pool.id);

      setWithdrawStep('signing');
      const signedTxXdr = await signTransaction(unsignedXdr);

      setWithdrawStep('submitting');
      await submitSignedXdr(signedTxXdr);
      toast('Withdrawal successful', 'success');

      // TODO(#1736): poll RPC getTransaction(hash) until SUCCESS/FAILED before refresh
      setContributors([]);
      await fetchPool(Number(pool.id));
    } catch (err: unknown) {
      const error = err as Error;
      toast(`Failed to withdraw funds: ${error.message}`, 'error');
      reportError(error, { page: 'pool-detail', action: 'withdraw' });
    } finally {
      setWithdrawStep('idle');
    }
  };

  const withdrawLabel = () => {
    switch (withdrawStep) {
      case 'creating':
        return 'Preparing...';
      case 'signing':
        return 'Signing...';
      case 'submitting':
        return 'Submitting...';
      default:
        return 'Withdraw Funds';
    }
  };

  const handleClosePool = async () => {
    if (!pool || !publicKey) return;
    try {
      setIsClosing(true);
      const { unsignedXdr } = await closePool(pool.id);

      const signedTxXdr = await signTransaction(unsignedXdr);

      await submitSignedXdr(signedTxXdr);
      toast('Pool closed successfully', 'success');

      await fetchPool(Number(pool.id));
    } catch (err: unknown) {
      toast(`Failed to close pool: ${parseApiError(err)}`, 'error');
      reportError(err, { page: 'pool-detail', action: 'close-pool' });
    } finally {
      setIsClosing(false);
    }
  };

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    if (!id) return;
    const loadPool = async () => {
      const p = await fetchPool(Number(id));
      if (!p) {
        if (!usePoolsStore.getState().poolNotFound) router.replace('/pools');
      } else {
        setContributors([]);
      }
    };
    loadPool();
  }, [id, fetchPool, router]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const loadComments = async () => {
      setCommentsLoading(true);
      try {
        const raw = await fetchPoolComments(id);
        if (!cancelled) {
          setComments(mapApiComments(raw as unknown as ApiComment[]));
        }
      } catch (err) {
        if (!cancelled) {
          reportError(err, { page: 'pool-detail', action: 'load-comments' });
          toast('Failed to load comments', 'error');
        }
      } finally {
        if (!cancelled) setCommentsLoading(false);
      }
    };
    loadComments();
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const loadRefundDeadline = async () => {
      try {
        const [deadlineLedger, latest] = await Promise.all([
          contractService.getPoolDeadline(Number(id)),
          contractService.getLatestLedger(),
        ]);
        if (!cancelled && deadlineLedger > 0) {
          setRefundDeadlineMs(estimateLedgerTimeMs(deadlineLedger, latest));
        }
      } catch (err) {
        if (!cancelled) console.error(err);
      }
    };
    loadRefundDeadline();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (poolNotFound) {
    notFound();
  }

  if (loading) {
    return <PoolDetailSkeleton />;
  }

  if (!pool) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
        <EmptyState
          icon="not-found"
          iconTone="muted"
          title="Pool not found"
          description="This pool does not exist or has been removed."
          action={{ label: 'Browse Pools', href: '/pools' }}
        />
      </main>
    );
  }

  const timeline: TimelineEvent[] = [];
  const pct = Math.min(100, Math.round((pool.raised / pool.target) * 100));
  const isOwner = publicKey !== null && publicKey === pool.creator;
  const isCompleted = pool.status === 'Completed';
  const isActive = pool.status === 'Active';
  const lastUpdated = pool.createdAt;
  const deadlineMs = applicationDeadlineMs(pool.applicationDeadline);
  const applicationsEnded = deadlineMs !== null && deadlineMs <= now;

  // Impact Dashboard Calculations
  const averageDonation =
    contributors.length > 0
      ? (
          contributors.reduce((acc, c) => acc + c.amount, 0) /
          contributors.length
        ).toFixed(1)
      : '0';

  // For visual chart: let's group donations by month or just show the top 5 donations
  const chartData = contributors.slice(0, 5).map((c) => ({
    label: c.address.slice(0, 4) + '...' + c.address.slice(-4),
    value: c.amount,
    pct: Math.min(100, Math.round((c.amount / pool.target) * 100)),
  }));

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <nav
        aria-label="Breadcrumb"
        className="mb-6 flex items-center gap-2 text-sm text-[var(--color-text-muted)]"
      >
        <Link href="/pools" className="hover:text-brand-600 transition-colors">
          Pools
        </Link>
        <ChevronRightIcon />
        <span
          className="font-medium text-[var(--color-text)]"
          aria-current="page"
        >
          {pool.title}
        </span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-8">
          <section aria-labelledby="pool-title">
            <div
              className="mb-6 flex h-40 w-full items-center justify-center rounded-2xl sm:h-56"
              style={{ backgroundColor: pool.imageColor }}
              aria-hidden="true"
            >
              <PoolIcon className="size-16 text-white/60" />
            </div>

            <div className="flex flex-wrap items-start gap-3">
              <h1
                id="pool-title"
                className="flex-1 text-2xl font-bold tracking-tight sm:text-3xl"
              >
                {pool.title}
              </h1>
              <StatusBadge status={pool.status} />
              <CopyButton
                text={
                  typeof window !== 'undefined'
                    ? window.location.href
                    : `/pools/${pool.id}`
                }
                iconOnly
                aria-label="Copy pool link"
              />
            </div>

            <div className="mt-2 flex flex-wrap gap-3 text-sm text-[var(--color-text-muted)]">
              <span className="inline-flex items-center gap-1">
                <TagIcon />
                {pool.category}
              </span>
              {pool.createdAt && (
                <span className="inline-flex items-center gap-1">
                  <CalendarIcon />
                  Created {pool.createdAt}
                </span>
              )}
              {lastUpdated && (
                <span className="inline-flex items-center gap-1">
                  <ClockIcon />
                  Updated {lastUpdated}
                </span>
              )}
            </div>

            <p className="mt-4 leading-relaxed text-[var(--color-text-muted)]">
              {pool.description}
            </p>
          </section>

          {pool.creator && (
            <section
              aria-labelledby="creator-heading"
              className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-5"
            >
              <h2 id="creator-heading" className="mb-3 text-sm font-semibold">
                Pool Creator
              </h2>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  <WalletAddress address={pool.creator} />
                  <Link
                    href={`/creators/${pool.creator}`}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    View creator profile
                  </Link>
                </div>
                {isOwner && (
                  <div className="flex gap-2">
                    <Link
                      href={`/pools/${pool.id}/edit`}
                      className="w-fit rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--color-border)] transition-colors"
                    >
                      Edit Pool
                    </Link>
                    {isActive && (
                      <button
                        type="button"
                        onClick={handleClosePool}
                        disabled={isClosing}
                        className="w-fit rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-100 transition-colors disabled:opacity-50"
                      >
                        {isClosing ? (
                          <span className="flex items-center gap-1">
                            <span className="size-3 animate-spin rounded-full border-2 border-red-600 border-t-transparent" />
                            Closing...
                          </span>
                        ) : (
                          'Close Pool'
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}

          <section aria-labelledby="contributors-heading">
            <h2
              id="contributors-heading"
              className="mb-4 text-lg font-semibold"
            >
              Contributors
              <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">
                ({contributors.length})
              </span>
            </h2>

            {contributors.length === 0 ? (
              <EmptyState
                variant="compact"
                icon="contributors"
                iconTone="muted"
                title="No contributions yet"
                description="Be the first to support this pool."
                action={
                  isActive && !applicationsEnded
                    ? {
                        label: 'Donate Now',
                        onClick: () => setDonateOpen(true),
                      }
                    : undefined
                }
                steps={[
                  { text: 'Connect your Stellar wallet' },
                  { text: 'Choose an amount to donate' },
                  { text: 'Confirm the transaction in Freighter' },
                ]}
              />
            ) : (
              <ul className="flex flex-col gap-2" role="list">
                {contributors.map((c, i) => (
                  <li
                    key={i}
                    className="flex flex-col gap-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span
                      className="max-w-xs truncate font-mono text-xs text-[var(--color-text-muted)]"
                      title={c.address}
                    >
                      {c.address}
                    </span>
                    <div className="flex items-center gap-4 text-sm">
                      <span className="font-semibold text-brand-600">
                        {c.amount.toLocaleString()} XLM
                      </span>
                      <span className="text-[var(--color-text-muted)]">
                        {c.donatedAt}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Impact Dashboard */}
          <section
            aria-labelledby="impact-heading"
            className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-5 sm:p-8"
          >
            <h2 id="impact-heading" className="mb-6 text-xl font-bold">
              Impact Dashboard
            </h2>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-8">
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-center">
                <p className="text-sm text-[var(--color-text-muted)]">
                  Total Raised
                </p>
                <p className="mt-1 text-2xl font-bold text-brand-600">
                  {pool.raised.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-center">
                <p className="text-sm text-[var(--color-text-muted)]">Donors</p>
                <p className="mt-1 text-2xl font-bold text-brand-600">
                  {contributors.length}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-center">
                <p className="text-sm text-[var(--color-text-muted)]">
                  Avg Donation
                </p>
                <p className="mt-1 text-2xl font-bold text-brand-600">
                  {averageDonation}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-center">
                <p className="text-sm text-[var(--color-text-muted)]">
                  Progress
                </p>
                <p className="mt-1 text-2xl font-bold text-brand-600">{pct}%</p>
              </div>
            </div>

            {chartData.length > 0 && (
              <div>
                <h3 className="mb-4 text-sm font-semibold text-[var(--color-text-muted)]">
                  Recent Top Donations
                </h3>
                <div className="flex flex-col gap-3">
                  {chartData.map((d, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <span className="w-20 truncate text-xs text-[var(--color-text-muted)]">
                        {d.label}
                      </span>
                      <div className="flex-1 h-3 rounded-full bg-[var(--color-border)] overflow-hidden">
                        <div
                          className="h-full bg-brand-400 rounded-full"
                          style={{ width: `${Math.max(2, d.pct)}%` }}
                        />
                      </div>
                      <span className="w-16 text-right text-xs font-semibold">
                        {d.value} XLM
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section aria-labelledby="comments-heading">
            <h2 id="comments-heading" className="mb-4 text-lg font-semibold">
              Discussion
              <span className="ml-2 text-sm font-normal text-[var(--color-text-muted)]">
                (
                {comments.reduce(
                  (sum, comment) =>
                    sum +
                    (comment.deleted ? 0 : 1) +
                    comment.replies.filter((reply) => !reply.deleted).length,
                  0
                )}
                )
              </span>
            </h2>
            <CommentsSection
              poolId={id}
              comments={comments}
              setComments={setComments}
              currentUserAddress={publicKey}
              loading={commentsLoading}
            />
          </section>

          <section aria-labelledby="timeline-heading">
            <h2 id="timeline-heading" className="mb-4 text-lg font-semibold">
              History
            </h2>

            {timeline.length === 0 ? (
              <EmptyState
                variant="compact"
                icon="history"
                iconTone="muted"
                title="No activity yet"
                description="Pool milestones and donations will appear here as they happen."
              />
            ) : (
              <ol
                className="relative border-l border-[var(--color-border)] pl-6"
                role="list"
              >
                {timeline.map((event) => (
                  <li key={event.id} className="mb-6 last:mb-0">
                    <div
                      className="absolute -left-1.5 size-3 rounded-full border-2 border-[var(--color-surface)] bg-brand-500"
                      aria-hidden="true"
                    />
                    <time
                      dateTime={event.date}
                      className="mb-1 block text-xs text-[var(--color-text-muted)]"
                    >
                      {event.date}
                    </time>
                    <p className="text-sm font-medium">
                      {event.label}
                      {event.amount !== undefined && (
                        <span className="ml-2 font-normal text-brand-600">
                          +{event.amount.toLocaleString()} XLM
                        </span>
                      )}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <aside
          className="flex flex-col gap-6"
          aria-label="Pool funding details"
        >
          <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-6">
            <p className="text-3xl font-bold text-brand-600">
              {pool.raised.toLocaleString()}{' '}
              <span className="text-lg font-semibold">XLM</span>
            </p>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              raised of {pool.target.toLocaleString()} XLM goal
            </p>

            <div className="mt-4">
              <div
                className="h-3 w-full overflow-hidden rounded-full bg-[var(--color-border)]"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Funding progress: ${pct}%`}
              >
                <div
                  className="h-full rounded-full bg-brand-500 transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="mt-1 text-right text-xs font-semibold text-brand-600">
                {pct}%
              </p>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[var(--color-border)] pt-5">
              <div>
                <p className="text-lg font-bold">{contributors.length}</p>
                <p className="text-xs text-[var(--color-text-muted)]">
                  Contributors
                </p>
              </div>
              <div>
                <p className="text-lg font-bold">
                  {isCompleted ? 'Done' : 'Active'}
                </p>
                <p className="text-xs text-[var(--color-text-muted)]">Status</p>
              </div>
            </div>

            {(deadlineMs !== null || refundDeadlineMs !== null) && (
              <dl className="mt-5 flex flex-col gap-3 border-t border-[var(--color-border)] pt-5 text-sm">
                {deadlineMs !== null && (
                  <div>
                    <dt className="text-xs text-[var(--color-text-muted)]">
                      Application deadline
                    </dt>
                    <dd className="font-semibold">
                      <time dateTime={new Date(deadlineMs).toISOString()}>
                        {formatDeadlineDate(deadlineMs)}
                      </time>
                      <span className="ml-2 text-xs font-normal text-[var(--color-text-muted)]">
                        {applicationsEnded
                          ? 'Ended'
                          : `closes in ${formatTimeUntil(deadlineMs, now)}`}
                      </span>
                    </dd>
                  </div>
                )}
                {refundDeadlineMs !== null && (
                  <div>
                    <dt className="text-xs text-[var(--color-text-muted)]">
                      Refunds available until
                    </dt>
                    <dd className="font-semibold">
                      <time dateTime={new Date(refundDeadlineMs).toISOString()}>
                        ~{formatDeadlineDate(refundDeadlineMs)}
                      </time>
                      <span className="ml-2 text-xs font-normal text-[var(--color-text-muted)]">
                        {refundDeadlineMs <= now
                          ? 'Ended'
                          : `in ${formatTimeUntil(refundDeadlineMs, now)}`}
                      </span>
                    </dd>
                  </div>
                )}
              </dl>
            )}

            {!applicationsEnded && (
              <button
                type="button"
                onClick={() => setDonateOpen(true)}
                disabled={!isActive}
                className="mt-6 w-full rounded-full bg-brand-600 px-6 py-3 text-sm font-semibold text-white hover:bg-brand-700 transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              >
                {isCompleted ? 'Pool Closed' : 'Donate Now'}
              </button>
            )}

            {isOwner && isCompleted && (
              <button
                type="button"
                onClick={handleWithdraw}
                disabled={withdrawStep !== 'idle'}
                className="mt-3 w-full rounded-full border border-brand-600 px-6 py-3 text-sm font-semibold text-brand-600 hover:bg-brand-50 transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              >
                {withdrawStep !== 'idle' && (
                  <span className="mr-2 inline-block size-4 animate-spin rounded-full border-2 border-brand-600 border-t-transparent align-middle" />
                )}
                {withdrawLabel()}
              </button>
            )}

            <div className="mt-4">
              <CopyButton
                text={
                  typeof window !== 'undefined'
                    ? window.location.href
                    : `/pools/${pool.id}`
                }
                label="Copy Pool Link"
                copiedLabel="Link Copied!"
                className="w-full justify-center"
              />
            </div>

            {!publicKey && isActive && !applicationsEnded && (
              <p className="mt-3 text-center text-xs text-[var(--color-text-muted)]">
                Connect your wallet to donate to this pool.
              </p>
            )}
          </div>
        </aside>
      </div>

      {donateOpen && (
        <DonateModal
          pool={pool}
          onClose={() => setDonateOpen(false)}
          onDonationSuccess={() => fetchPool(Number(id))}
        />
      )}
    </main>
  );
}

export default function PoolDetailPage() {
  return (
    <ErrorBoundary>
      <PoolDetailPageContent />
    </ErrorBoundary>
  );
}

function StatusBadge({ status }: { status: Pool['status'] }) {
  const styles =
    status === 'Active'
      ? 'bg-success-light text-success-dark'
      : 'bg-[var(--color-surface-raised)] text-[var(--color-text-muted)] border border-[var(--color-border)]';

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${styles}`}
      aria-label={`Pool status: ${status}`}
    >
      {status}
    </span>
  );
}

function PoolDetailSkeleton() {
  return (
    <main
      className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10"
      aria-busy="true"
      aria-label="Loading pool details"
    >
      <div className="mb-6 h-4 w-32 animate-pulse rounded-full bg-[var(--color-border)]" />
      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-6">
          <div className="h-56 w-full animate-pulse rounded-2xl bg-[var(--color-border)]" />
          <div className="h-8 w-2/3 animate-pulse rounded-full bg-[var(--color-border)]" />
          <div className="h-20 w-full animate-pulse rounded-xl bg-[var(--color-border)]" />
        </div>
        <div className="h-64 w-full animate-pulse rounded-2xl bg-[var(--color-border)]" />
      </div>
    </main>
  );
}

// ── CommentsSection ──────────────────────────────────────────────────────────

interface CommentsSectionProps {
  poolId: string;
  comments: Comment[];
  setComments: React.Dispatch<React.SetStateAction<Comment[]>>;
  currentUserAddress: string | null;
  loading?: boolean;
}

function CommentsSection({
  poolId,
  comments,
  setComments,
  currentUserAddress,
  loading = false,
}: CommentsSectionProps) {
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());

  async function handleReportComment(id: string) {
    if (!currentUserAddress) return;
    try {
      const result = await reportPoolComment(poolId, id);
      setReportedIds((prev) => new Set(prev).add(id));
      if (result.hidden) {
        setComments((prev) =>
          prev.map((c) => {
            if (c.id === id) {
              return {
                ...c,
                authorAddress: '',
                text: '[This comment has been hidden]',
                hiddenAt: new Date().toISOString(),
              };
            }
            return {
              ...c,
              replies: c.replies.map((r) =>
                r.id === id
                  ? {
                      ...r,
                      authorAddress: '',
                      text: '[This comment has been hidden]',
                      hiddenAt: new Date().toISOString(),
                    }
                  : r
              ),
            };
          })
        );
      }
      toast('Comment reported', 'success');
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response
        ?.status;
      if (status === 409) {
        setReportedIds((prev) => new Set(prev).add(id));
      }
      toast(parseApiError(err), 'error');
    }
  }

  async function handleAddComment(text: string) {
    if (!currentUserAddress) return;
    const optimisticId = `optimistic-${crypto.randomUUID()}`;
    const newComment: Comment = {
      id: optimisticId,
      poolId,
      authorAddress: currentUserAddress,
      text,
      createdAt: new Date().toISOString(),
      parentId: null,
      replies: [],
    };
    setComments((prev) => [newComment, ...prev]);
    try {
      const saved = await createPoolComment(poolId, { text });
      const mapped = mapApiComment(saved as unknown as ApiComment);
      setComments((prev) =>
        prev.map((c) => (c.id === optimisticId ? mapped : c))
      );
    } catch (err) {
      reportError(err, { page: 'pool-detail', action: 'add-comment' });
      setComments((prev) => prev.filter((c) => c.id !== optimisticId));
      toast(parseApiError(err), 'error');
    }
  }

  async function handleAddReply(parentId: string, text: string) {
    if (!currentUserAddress) return;
    const optimisticId = `optimistic-${crypto.randomUUID()}`;
    const newReply: Comment = {
      id: optimisticId,
      poolId,
      authorAddress: currentUserAddress,
      text,
      createdAt: new Date().toISOString(),
      parentId,
      replies: [],
    };
    setComments((prev) =>
      prev.map((c) =>
        c.id === parentId ? { ...c, replies: [...c.replies, newReply] } : c
      )
    );
    try {
      const saved = await createPoolComment(poolId, { text, parentId });
      const mapped = mapApiComment(saved as unknown as ApiComment);
      setComments((prev) =>
        prev.map((c) =>
          c.id === parentId
            ? {
                ...c,
                replies: c.replies.map((r) =>
                  r.id === optimisticId ? mapped : r
                ),
              }
            : c
        )
      );
    } catch (err) {
      reportError(err, { page: 'pool-detail', action: 'add-reply' });
      setComments((prev) =>
        prev.map((c) =>
          c.id === parentId
            ? { ...c, replies: c.replies.filter((r) => r.id !== optimisticId) }
            : c
        )
      );
      toast(parseApiError(err), 'error');
    }
  }

  async function handleEditComment(
    id: string,
    text: string,
    isReply: boolean,
    parentId?: string
  ) {
    if (!currentUserAddress) return;
    const previous = comments;
    const updatedAt = new Date().toISOString();
    if (isReply && parentId) {
      setComments((prev) =>
        prev.map((c) =>
          c.id === parentId
            ? {
                ...c,
                replies: c.replies.map((r) =>
                  r.id === id ? { ...r, text, updatedAt } : r
                ),
              }
            : c
        )
      );
    } else {
      setComments((prev) =>
        prev.map((c) => (c.id === id ? { ...c, text, updatedAt } : c))
      );
    }
    try {
      await updatePoolComment(poolId, id, { text });
    } catch (err) {
      reportError(err, { page: 'pool-detail', action: 'edit-comment' });
      setComments(previous);
      toast(parseApiError(err), 'error');
    }
  }

  async function handleDeleteComment(
    id: string,
    isReply: boolean,
    parentId?: string
  ) {
    if (!currentUserAddress) return;
    const previous = comments;
    if (isReply && parentId) {
      setComments((prev) =>
        prev.map((c) =>
          c.id === parentId
            ? { ...c, replies: c.replies.filter((r) => r.id !== id) }
            : c
        )
      );
    } else {
      // A deleted comment with live replies stays as a placeholder so the
      // replies remain visible (#1881).
      setComments((prev) =>
        prev.flatMap((comment) => {
          if (comment.id !== id) return [comment];
          if (comment.replies.length === 0) return [];
          return [
            { ...comment, authorAddress: '', text: '', deleted: true },
          ];
        })
      );
    }
    try {
      await deletePoolComment(poolId, id);
    } catch (err) {
      reportError(err, { page: 'pool-detail', action: 'delete-comment' });
      setComments(previous);
      toast(parseApiError(err), 'error');
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <CommentForm
        onSubmit={handleAddComment}
        currentUserAddress={currentUserAddress}
        placeholder="Share a thought or ask a question…"
      />

      {loading ? (
        <div
          className="flex flex-col gap-3"
          aria-busy="true"
          aria-label="Loading comments"
        >
          <div className="h-20 w-full animate-pulse rounded-xl bg-[var(--color-border)]" />
          <div className="h-20 w-full animate-pulse rounded-xl bg-[var(--color-border)]" />
        </div>
      ) : comments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--color-border)] bg-[var(--color-surface-raised)] px-4 py-8 text-center">
          <p className="font-semibold">No comments yet</p>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Be the first to start the discussion.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-4" role="list">
          {comments.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              currentUserAddress={currentUserAddress}
              onReply={(text) => handleAddReply(comment.id, text)}
              onEdit={(text) => handleEditComment(comment.id, text, false)}
              onDelete={() => handleDeleteComment(comment.id, false)}
              onEditReply={(replyId, text) =>
                handleEditComment(replyId, text, true, comment.id)
              }
              onDeleteReply={(replyId) =>
                handleDeleteComment(replyId, true, comment.id)
              }
              onReport={() => handleReportComment(comment.id)}
              onReportReply={(replyId) => handleReportComment(replyId)}
              reportedIds={reportedIds}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

// ── CommentForm ──────────────────────────────────────────────────────────────

interface CommentFormProps {
  onSubmit: (text: string) => void | Promise<void>;
  currentUserAddress: string | null;
  placeholder?: string;
  initialValue?: string;
  onCancel?: () => void;
  submitLabel?: string;
}

function CommentForm({
  onSubmit,
  currentUserAddress,
  placeholder = 'Write a comment…',
  initialValue = '',
  onCancel,
  submitLabel = 'Post',
}: CommentFormProps) {
  const [text, setText] = useState(initialValue);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    void onSubmit(trimmed);
    setText('');
    await onSubmit(trimmed);
  }

  if (!currentUserAddress) {
    return (
      <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-4 py-3 text-sm text-[var(--color-text-muted)]">
        Connect your wallet to join the discussion.
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      <label className="sr-only" htmlFor="comment-input">
        {placeholder}
      </label>
      <textarea
        id="comment-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        rows={3}
        className="w-full resize-none rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-sm placeholder:text-[var(--color-text-muted)] focus:outline-none focus:ring-2 focus:ring-brand-500"
        aria-label={placeholder}
      />
      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--color-surface-raised)] transition-colors"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={!text.trim()}
          className="rounded-full bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

// ── CommentItem ───────────────────────────────────────────────────────────────

interface CommentItemProps {
  comment: Comment;
  currentUserAddress: string | null;
  onReply: (text: string) => void | Promise<void>;
  onEdit: (text: string) => void | Promise<void>;
  onDelete: () => void | Promise<void>;
  onEditReply: (replyId: string, text: string) => void | Promise<void>;
  onDeleteReply: (replyId: string) => void | Promise<void>;
  onReport?: () => void | Promise<void>;
  onReportReply?: (replyId: string) => void | Promise<void>;
  reportedIds?: Set<string>;
  isReply?: boolean;
}

function formatCommentDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// The server sets updatedAt on insert, so allow a small gap before treating a
// comment as edited.
const EDIT_THRESHOLD_MS = 1000;

function isCommentEdited(comment: Comment) {
  if (!comment.updatedAt) return false;
  return (
    new Date(comment.updatedAt).getTime() -
      new Date(comment.createdAt).getTime() >
    EDIT_THRESHOLD_MS
  );
}

function CommentItem({
  comment,
  currentUserAddress,
  onReply,
  onEdit,
  onDelete,
  onEditReply,
  onDeleteReply,
  onReport,
  onReportReply,
  reportedIds,
  isReply = false,
}: CommentItemProps) {
  const [showReplyForm, setShowReplyForm] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const isHidden = Boolean(comment.hiddenAt);
  const isDeleted = comment.deleted === true;
  const isOwn =
    !isHidden &&
    !isDeleted &&
    currentUserAddress !== null &&
    currentUserAddress === comment.authorAddress;
  const canReport =
    !isHidden &&
    !isDeleted &&
    currentUserAddress !== null &&
    !isOwn &&
    Boolean(onReport);
  const isReported = reportedIds?.has(comment.id) ?? false;
  const shortAddress = comment.authorAddress
    ? `${comment.authorAddress.slice(0, 6)}…${comment.authorAddress.slice(-4)}`
    : 'Hidden user';

  return (
    <li
      className={`rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 ${isReply ? 'ml-6 border-l-2 border-l-brand-200' : ''}`}
    >
      {!isDeleted && (
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <span
              className="font-mono text-xs font-medium text-brand-600"
              title={comment.authorAddress || undefined}
            >
              {shortAddress}
            </span>
            <time
              dateTime={comment.createdAt}
              className="text-xs text-[var(--color-text-muted)]"
            >
              {formatCommentDate(comment.createdAt)}
              {isCommentEdited(comment) && (
                <span
                  className="ml-1 italic"
                  title={`Edited ${formatCommentDate(comment.updatedAt!)}`}
                >
                  (edited)
                </span>
              )}
            </time>
          </div>
          {(isOwn || canReport) && (
            <div className="flex items-center gap-2">
              {isOwn && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="text-xs text-[var(--color-text-muted)] hover:text-brand-600 transition-colors"
                    aria-label="Edit comment"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDelete()}
                    className="text-xs text-[var(--color-text-muted)] hover:text-red-600 transition-colors"
                    aria-label="Delete comment"
                  >
                    Delete
                  </button>
                </>
              )}
              {canReport && (
                <button
                  type="button"
                  disabled={isReported}
                  onClick={() => void onReport?.()}
                  className="text-xs text-[var(--color-text-muted)] hover:text-amber-600 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label="Report comment"
                >
                  {isReported ? 'Reported' : 'Report'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {isDeleted ? (
        <p className="mt-2 text-sm italic text-[var(--color-text-muted)]">
          [comment deleted]
        </p>
      ) : isEditing ? (
        <div className="mt-2">
          <CommentForm
            onSubmit={async (text) => {
              await onEdit(text);
              setIsEditing(false);
            }}
            currentUserAddress={currentUserAddress}
            placeholder="Edit your comment…"
            initialValue={comment.text}
            onCancel={() => setIsEditing(false)}
            submitLabel="Save"
          />
        </div>
      ) : (
        <p
          className={`mt-2 text-sm ${
            isHidden
              ? 'italic text-[var(--color-text-muted)]'
              : 'text-[var(--color-text)]'
          }`}
        >
          {comment.text}
        </p>
      )}

      {!isReply && (
        <div className="mt-3">
          {!isDeleted && (
            <>
              <button
                type="button"
                onClick={() => setShowReplyForm((v) => !v)}
                className="text-xs text-[var(--color-text-muted)] hover:text-brand-600 transition-colors"
              >
                {showReplyForm
                  ? 'Cancel reply'
                  : `Reply${comment.replies.length > 0 ? ` (${comment.replies.length})` : ''}`}
              </button>

              {showReplyForm && (
                <div className="mt-3">
                  <CommentForm
                    onSubmit={async (text) => {
                      await onReply(text);
                      setShowReplyForm(false);
                    }}
                    currentUserAddress={currentUserAddress}
                    placeholder="Write a reply…"
                    onCancel={() => setShowReplyForm(false)}
                    submitLabel="Reply"
                  />
                </div>
              )}
            </>
          )}

          {comment.replies.length > 0 && (
            <ul className="mt-3 flex flex-col gap-3" role="list">
              {comment.replies.map((reply) => (
                <CommentItem
                  key={reply.id}
                  comment={reply}
                  currentUserAddress={currentUserAddress}
                  onReply={() => {}}
                  onEdit={(text) => onEditReply(reply.id, text)}
                  onDelete={() => onDeleteReply(reply.id)}
                  onEditReply={() => {}}
                  onDeleteReply={() => {}}
                  onReport={
                    onReportReply ? () => onReportReply(reply.id) : undefined
                  }
                  reportedIds={reportedIds}
                  isReply
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function parseApiError(err: unknown): string {
  const error = err as { response?: { data?: { message?: string } }; message?: string };
  return (
    error?.response?.data?.message ||
    error?.message ||
    'Something went wrong. Please try again.'
  );
}

function PoolIcon({ className = 'size-7' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.5}
      stroke="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 6v12m-3-2.818.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
      />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={2}
      stroke="currentColor"
      className="size-3.5"
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
    </svg>
  );
}

function TagIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.5}
      stroke="currentColor"
      className="size-4"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z"
      />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6 6h.008v.008H6V6Z"
      />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.5}
      stroke="currentColor"
      className="size-4"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5"
      />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={1.5}
      stroke="currentColor"
      className="size-4"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
      />
    </svg>
  );
}
