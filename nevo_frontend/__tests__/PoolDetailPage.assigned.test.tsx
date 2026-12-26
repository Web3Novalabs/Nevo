import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import PoolDetailPage from '@/app/pools/[id]/page';
import { usePoolsStore } from '@/src/store/poolsStore';
import {
  createPoolComment,
  deletePoolComment,
  fetchPoolComments,
  updatePoolComment,
} from '@/lib/api-client';
import { contractService } from '@/lib/contract-service';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
  }: {
    href: string;
    children: React.ReactNode;
  }) => <a href={href}>{children}</a>,
}));

const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: '404' }),
  useRouter: () => ({ replace: jest.fn() }),
  notFound: () => mockNotFound(),
}));

jest.mock('@/components/DonateModal', () => ({
  DonateModal: () => null,
}));

jest.mock('@/components/EmptyState', () => ({
  EmptyState: ({ title }: { title: string }) => <div>{title}</div>,
}));

jest.mock('@/components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

jest.mock('@/components/WalletAddress', () => ({
  WalletAddress: () => null,
}));

jest.mock('@/components/CopyButton', () => ({
  CopyButton: () => null,
}));

jest.mock('@/components/Toast', () => ({
  toast: jest.fn(),
}));

jest.mock('@/src/store/poolsStore', () => ({
  usePoolsStore: Object.assign(jest.fn(), {
    getState: () => ({ poolNotFound: false }),
  }),
}));

const mockWalletState: { publicKey: string | null } = { publicKey: null };

jest.mock('@/src/store/walletStore', () => ({
  useWalletStore: () => ({ publicKey: mockWalletState.publicKey, initialize: jest.fn() }),
}));

jest.mock('@/lib/api-client', () => ({
  closePool: jest.fn(),
  submitSignedXdr: jest.fn(),
  withdrawPool: jest.fn(),
  fetchPoolComments: jest.fn(),
  createPoolComment: jest.fn(),
  updatePoolComment: jest.fn(),
  deletePoolComment: jest.fn(),
}));

jest.mock('@/lib/contract-service', () => ({
  contractService: {
    getPoolDeadline: jest.fn(),
    getLatestLedger: jest.fn(),
  },
}));

jest.mock('@stellar/freighter-api', () => ({
  signTransaction: jest.fn(),
}));

const mockPool = {
  id: '404',
  title: 'Test Pool',
  description: 'A pool for testing',
  creator: 'GCREATOR',
  token: 'XLM',
  targetAmount: '1000',
  currentAmount: '100',
  deadline: '2099-01-01T00:00:00.000Z',
  status: 'active',
};

const mockComment = {
  id: 'c1',
  poolId: '404',
  author: 'GAUTHOR',
  content: 'Existing comment',
  createdAt: '2024-01-01T00:00:00.000Z',
};

const mockFetchPoolComments = fetchPoolComments as jest.Mock;
const mockGetPoolDeadline = contractService.getPoolDeadline as jest.Mock;
const mockGetLatestLedger = contractService.getLatestLedger as jest.Mock;
const mockCreatePoolComment = createPoolComment as jest.Mock;
const mockUpdatePoolComment = updatePoolComment as jest.Mock;
const mockDeletePoolComment = deletePoolComment as jest.Mock;

describe('PoolDetailPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWalletState.publicKey = null;
    mockFetchPoolComments.mockResolvedValue([]);
    mockCreatePoolComment.mockResolvedValue(mockComment);
    mockUpdatePoolComment.mockResolvedValue(mockComment);
    mockDeletePoolComment.mockResolvedValue(undefined);
    mockGetPoolDeadline.mockResolvedValue(0);
    mockGetLatestLedger.mockResolvedValue({ sequence: 1000, closeTime: 0 });
  });

  it('renders a not-found state for a missing pool id', () => {
    (usePoolsStore as jest.Mock).mockReturnValue({
      currentPool: null,
      poolLoading: false,
      fetchPool: jest.fn().mockResolvedValue(null),
    });

    render(<PoolDetailPage />);

    expect(screen.getByText('Pool not found')).toBeInTheDocument();
  });

  it('calls notFound() when the API returns 404 for the pool', () => {
    (usePoolsStore as unknown as jest.Mock).mockReturnValue({
      currentPool: null,
      poolLoading: false,
      poolNotFound: true,
      fetchPool: jest.fn().mockResolvedValue(null),
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => render(<PoolDetailPage />)).toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalled();
  });

  describe('comments', () => {
    beforeEach(() => {
      (usePoolsStore as jest.Mock).mockReturnValue({
        currentPool: mockPool,
        poolLoading: false,
        fetchPool: jest.fn().mockResolvedValue(mockPool),
      });
    });

    it('loads comments from the backend on mount', async () => {
      mockFetchPoolComments.mockResolvedValue([mockComment]);

      render(<PoolDetailPage />);

      await waitFor(() => {
        expect(mockFetchPoolComments).toHaveBeenCalledWith('404');
      });
      expect(await screen.findByText('Existing comment')).toBeInTheDocument();
    });

    it('renders a deleted parent placeholder with its live replies', async () => {
      mockFetchPoolComments.mockResolvedValue([
        {
          ...mockComment,
          authorWallet: null,
          text: null,
          deleted: true,
          replies: [
            {
              ...mockComment,
              id: 'r1',
              authorWallet: 'GREPLYAUTHOR',
              text: 'Live reply',
              parentId: 'c1',
            },
          ],
        },
      ]);

      render(<PoolDetailPage />);

      expect(await screen.findByText('[comment deleted]')).toBeInTheDocument();
      expect(screen.getByText('Live reply')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /reply/i })
      ).not.toBeInTheDocument();
    });

    it('posts a comment through the API and shows it optimistically', async () => {
      mockWalletState.publicKey = 'GAUTHOR';
      let resolveCreate: (value: typeof mockComment) => void = () => {};
      mockCreatePoolComment.mockReturnValue(
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
      );

      render(<PoolDetailPage />);

      const input = await screen.findByPlaceholderText(/comment/i);
      fireEvent.change(input, { target: { value: 'New comment' } });
      fireEvent.click(screen.getByRole('button', { name: /post/i }));

      expect(await screen.findByText('New comment')).toBeInTheDocument();
      expect(mockCreatePoolComment).toHaveBeenCalledWith('404', 'New comment');

      resolveCreate({ ...mockComment, id: 'c2', content: 'New comment' });
      await waitFor(() => {
        expect(screen.getByText('New comment')).toBeInTheDocument();
      });
    });

    it('rolls back the optimistic comment when posting fails', async () => {
      mockWalletState.publicKey = 'GAUTHOR';
      mockCreatePoolComment.mockRejectedValue(new Error('network error'));

      render(<PoolDetailPage />);

      const input = await screen.findByPlaceholderText(/comment/i);
      fireEvent.change(input, { target: { value: 'Doomed comment' } });
      fireEvent.click(screen.getByRole('button', { name: /post/i }));

      await waitFor(() => {
        expect(screen.queryByText('Doomed comment')).not.toBeInTheDocument();
      });
    });

    it('disables posting when unauthenticated', async () => {
      mockWalletState.publicKey = null;

      render(<PoolDetailPage />);

      const input = await screen.findByPlaceholderText(/comment/i);
      fireEvent.change(input, { target: { value: 'Anonymous comment' } });
      const postButton = screen.getByRole('button', { name: /post/i });

      expect(postButton).toBeDisabled();
      fireEvent.click(postButton);
      expect(mockCreatePoolComment).not.toHaveBeenCalled();
    });

    it('only labels comments as edited when updatedAt is after createdAt', async () => {
      mockFetchPoolComments.mockResolvedValue([
        {
          id: 'c-new',
          poolId: '404',
          authorWallet: 'GAUTHOR',
          text: 'Fresh comment',
          parentId: null,
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.400Z',
        },
        {
          id: 'c-edited',
          poolId: '404',
          authorWallet: 'GAUTHOR',
          text: 'Changed comment',
          parentId: null,
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-02T12:00:00.000Z',
        },
      ]);

      render(<PoolDetailPage />);

      const fresh = await screen.findByText('Fresh comment');
      const edited = screen.getByText('Changed comment');
      expect(fresh.closest('li')).not.toHaveTextContent('(edited)');
      const label = within(edited.closest('li') as HTMLElement).getByText(
        '(edited)'
      );
      expect(label).toHaveAttribute('title', expect.stringMatching(/^Edited /));
    });
  });
  describe('deadlines', () => {
    const NOW = Date.UTC(2026, 0, 1);
    const DAY = 24 * 60 * 60 * 1000;

    function renderWithDeadline(deadlineMs: number | null) {
      const pool = {
        ...mockPool,
        status: 'Active',
        target: 1000,
        raised: 100,
        applicationDeadline:
          deadlineMs === null ? null : String(Math.floor(deadlineMs / 1000)),
      };
      (usePoolsStore as unknown as jest.Mock).mockReturnValue({
        currentPool: pool,
        poolLoading: false,
        fetchPool: jest.fn().mockResolvedValue(pool),
      });
      render(<PoolDetailPage />);
    }

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('shows the countdown and donate button before the deadline', () => {
      renderWithDeadline(NOW + 3 * DAY);
      expect(screen.getByText('Application deadline')).toBeInTheDocument();
      expect(screen.getByText('closes in 3 days')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Donate Now' })
      ).toBeInTheDocument();
    });

    it('still accepts donations just before the deadline', () => {
      renderWithDeadline(NOW + 30_000);
      expect(
        screen.getByText('closes in less than a minute')
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Donate Now' })
      ).toBeInTheDocument();
    });

    it('shows Ended and hides the donate button at the deadline', () => {
      renderWithDeadline(NOW);
      expect(screen.getByText('Ended')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Donate Now' })
      ).not.toBeInTheDocument();
    });

    it('hides the donate button after the deadline', () => {
      renderWithDeadline(NOW - DAY);
      expect(screen.getByText('Ended')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Donate Now' })
      ).not.toBeInTheDocument();
    });

    it('keeps the donate button when the pool has no deadline', () => {
      renderWithDeadline(null);
      expect(
        screen.queryByText('Application deadline')
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Donate Now' })
      ).toBeInTheDocument();
    });

    it('shows the refund deadline converted from the ledger sequence', async () => {
      // 17280 ledgers * 5s = 1 day after the latest ledger
      mockGetPoolDeadline.mockResolvedValue(1000 + 17280);
      mockGetLatestLedger.mockResolvedValue({
        sequence: 1000,
        closeTime: NOW / 1000,
      });
      renderWithDeadline(null);

      expect(
        await screen.findByText('Refunds available until')
      ).toBeInTheDocument();
      expect(mockGetPoolDeadline).toHaveBeenCalledWith(404);
      expect(screen.getByText('in 1 day')).toBeInTheDocument();
    });

    it('marks the refund window as ended once its ledger has passed', async () => {
      mockGetPoolDeadline.mockResolvedValue(500);
      mockGetLatestLedger.mockResolvedValue({
        sequence: 1000,
        closeTime: NOW / 1000,
      });
      renderWithDeadline(null);

      expect(
        await screen.findByText('Refunds available until')
      ).toBeInTheDocument();
      expect(screen.getByText('Ended')).toBeInTheDocument();
    });

    it('hides the refund deadline when the contract read fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mockGetPoolDeadline.mockRejectedValue(new Error('rpc down'));
      renderWithDeadline(null);

      await waitFor(() => expect(mockGetPoolDeadline).toHaveBeenCalled());
      expect(
        screen.queryByText('Refunds available until')
      ).not.toBeInTheDocument();
    });
  });
});
