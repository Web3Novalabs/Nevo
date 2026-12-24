import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { env } from '@/lib/env';
import { generatePageMetadata } from '@/lib/metadata';
import { CreatorProfile, type PublicProfile } from './CreatorProfile';

const STELLAR_PUBLIC_KEY = /^G[A-Z2-7]{55}$/;

type Params = Promise<{ publicKey: string }>;

type ProfileResult =
  | { status: 'ok'; profile: PublicProfile }
  | { status: 'not-found' }
  | { status: 'invalid' }
  | { status: 'error' };

async function loadProfile(publicKey: string): Promise<ProfileResult> {
  if (!STELLAR_PUBLIC_KEY.test(publicKey)) return { status: 'invalid' };
  try {
    const res = await fetch(
      `${env.NEXT_PUBLIC_API_BASE_URL}/users/${encodeURIComponent(publicKey)}`,
      { next: { revalidate: 60 } }
    );
    if (res.status === 404) return { status: 'not-found' };
    if (res.status === 400) return { status: 'invalid' };
    if (!res.ok) return { status: 'error' };
    return { status: 'ok', profile: (await res.json()) as PublicProfile };
  } catch {
    return { status: 'error' };
  }
}

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { publicKey } = await params;
  const result = await loadProfile(publicKey);
  const short = `${publicKey.slice(0, 6)}…${publicKey.slice(-4)}`;
  const name =
    result.status === 'ok' ? result.profile.displayName || short : short;
  return generatePageMetadata({
    title: `${name} · Creator on Nevo`,
    description: `See the fundraising pools created by ${name} on Nevo.`,
    path: `/creators/${publicKey}`,
  });
}

export default async function CreatorPage({ params }: { params: Params }) {
  const { publicKey } = await params;
  const result = await loadProfile(publicKey);

  if (result.status === 'not-found') notFound();

  if (result.status !== 'ok') {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
        <div
          role="alert"
          className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-6 text-center"
        >
          <p className="font-semibold">
            {result.status === 'invalid'
              ? 'Invalid creator address'
              : 'Could not load this creator'}
          </p>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            {result.status === 'invalid'
              ? 'This is not a valid Stellar public key.'
              : 'Something went wrong. Please try again later.'}
          </p>
        </div>
      </main>
    );
  }

  return <CreatorProfile profile={result.profile} />;
}
