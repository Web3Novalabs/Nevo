import React from 'react';
import { render, screen } from '@testing-library/react';
import CreatorPage, { generateMetadata } from '@/app/creators/[publicKey]/page';
import { CreatorProfile } from '@/app/creators/[publicKey]/CreatorProfile';
import { usePaginatedPools } from '@/hooks/usePaginatedPools';

const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

jest.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
  }: {
    href: string;
    children?: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));

jest.mock('@/components/WalletAddress', () => ({
  WalletAddress: ({ address }: { address: string }) => <span>{address}</span>,
}));

jest.mock('@/hooks/usePaginatedPools', () => ({
  usePaginatedPools: jest.fn(),
}));

const VALID_KEY = 'G' + 'A'.repeat(55);

const profile = {
  publicKey: VALID_KEY,
  displayName: 'Jane Doe',
  joinedAt: '2024-01-15T10:30:00.000Z',
  poolsCreated: 1,
  totalRaised: '0',
};

const params = (publicKey: string) => Promise.resolve({ publicKey });

function mockFetch(status: number, body: unknown = {}) {
  global.fetch = jest.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  jest.clearAllMocks();
  (usePaginatedPools as jest.Mock).mockReturnValue({
    pools: [],
    totalPages: 1,
    currentPage: 1,
    setPage: jest.fn(),
    loading: false,
    error: null,
  });
});

describe('CreatorPage', () => {
  it('renders the creator profile', async () => {
    mockFetch(200, profile);
    render(await CreatorPage({ params: params(VALID_KEY) }));
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText(VALID_KEY)).toBeInTheDocument();
    expect(screen.getByText(/Member since/)).toBeInTheDocument();
    expect(usePaginatedPools).toHaveBeenCalledWith(
      expect.objectContaining({ creator: VALID_KEY })
    );
  });

  it('calls notFound() for an unknown user', async () => {
    mockFetch(404);
    await expect(CreatorPage({ params: params(VALID_KEY) })).rejects.toThrow(
      'NEXT_NOT_FOUND'
    );
    expect(mockNotFound).toHaveBeenCalled();
  });

  it('shows an error state for an invalid key without calling the API', async () => {
    mockFetch(200, profile);
    render(await CreatorPage({ params: params('not-a-key') }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Invalid creator address'
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('shows an error state when the API fails', async () => {
    mockFetch(500);
    render(await CreatorPage({ params: params(VALID_KEY) }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load this creator'
    );
  });

  it('uses the display name in metadata', async () => {
    mockFetch(200, profile);
    const metadata = await generateMetadata({ params: params(VALID_KEY) });
    expect(metadata.title).toContain('Jane Doe');
  });
});

describe('CreatorProfile', () => {
  it('lists the creator pools', () => {
    (usePaginatedPools as jest.Mock).mockReturnValue({
      pools: [
        {
          id: '7',
          title: 'Clean Water',
          description: 'Wells',
          category: 'Health',
          status: 'Active',
          target: 100,
          raised: 10,
          imageColor: '#000',
          creator: VALID_KEY,
        },
      ],
      totalPages: 1,
      currentPage: 1,
      setPage: jest.fn(),
      loading: false,
      error: null,
    });
    render(<CreatorProfile profile={profile} />);
    expect(screen.getByText('Clean Water')).toBeInTheDocument();
  });

  it('shows an empty state when there are no pools', () => {
    render(<CreatorProfile profile={profile} />);
    expect(screen.getByText('No pools yet')).toBeInTheDocument();
  });
});
