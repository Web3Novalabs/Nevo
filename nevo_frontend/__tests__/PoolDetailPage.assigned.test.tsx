import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PoolDetailPage from '@/app/pools/[id]/page';
import { usePoolsStore } from '@/src/store/poolsStore';
import {
  createPoolComment,
  deletePoolComment,
  fetchComments,
  updatePoolComment,
} from '@/lib/api-client';

const mockRouter = { replace: jest.fn() };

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

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: '404' }),
  useRouter: () => mockRouter,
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

jest.mock('@/components/NotificationCenter', () => ({
  useNotificationCenter: () => ({ notify: jest.fn() }),
}));

jest.mock('@/src/store/poolsStore', () => ({
  usePoolsStore: jest.fn(),
}));

const mockWalletState: { publicKey: string | null } = { publicKey: null };

jest.mock('@/src/store/walletStore', () => ({
  useWalletStore: () => ({
    publicKey: mockWalletState.publicKey,
    initialize: jest.fn(),
  }),
}));

jest.mock('@/lib/api-client', () => ({
  closePool: jest.fn(),
  submitSignedXdr: jest.fn(),
  withdrawPool: jest.fn(),
  fetchComments: jest.fn(),
  createPoolComment: jest.fn(),
  updatePoolComment: jest.fn(),
  deletePoolComment: jest.fn(),
}));

jest.mock('@/lib/stellar', () => ({
  signTransaction: jest.fn(),
}));

jest.mock('@/lib/env', () => ({
  NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
}));

const mockPool = {
  id: '404',
  title: 'Test Pool',
  description: 'A pool for testing',
  category: 'Community',
  status: 'Active',
  target: 1000,
  raised: 100,
  imageColor: '#4f46e5',
  creator: 'GCREATOR',
  createdAt: '2024-01-01T00:00:00.000Z',
};

const mockComment = {
  id: 'c1',
  poolId: '404',
  authorWallet: 'GAUTHOR',
  text: 'Existing comment',
  parentId: null,
  createdAt: '2024-01-01T00:00:00.000Z',
  deletedAt: null,
};

const mockFetchComments = fetchComments as jest.Mock;
const mockCreatePoolComment = createPoolComment as jest.Mock;
const mockUpdatePoolComment = updatePoolComment as jest.Mock;
const mockDeletePoolComment = deletePoolComment as jest.Mock;

describe('PoolDetailPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWalletState.publicKey = null;
    mockFetchComments.mockResolvedValue({
      data: [],
      total: 0,
      totalWithReplies: 0,
      page: 1,
      limit: 20,
    });
    mockCreatePoolComment.mockResolvedValue(mockComment);
    mockUpdatePoolComment.mockResolvedValue(mockComment);
    mockDeletePoolComment.mockResolvedValue(undefined);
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

  describe('comments', () => {
    beforeEach(() => {
      (usePoolsStore as jest.Mock).mockReturnValue({
        currentPool: mockPool,
        poolLoading: false,
        fetchPool: jest.fn().mockResolvedValue(mockPool),
      });
    });

    it('loads comments from the backend on mount', async () => {
      mockFetchComments.mockResolvedValue({
        data: [mockComment],
        total: 1,
        totalWithReplies: 1,
        page: 1,
        limit: 20,
      });

      render(<PoolDetailPage />);

      await waitFor(() => {
        expect(mockFetchComments).toHaveBeenCalledWith('404');
      });
      expect(await screen.findByText('Existing comment')).toBeInTheDocument();
    });

    it('renders a deleted parent placeholder with its live replies', async () => {
      mockFetchComments.mockResolvedValue({
        data: [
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
        ],
        total: 0,
        totalWithReplies: 1,
        page: 1,
        limit: 20,
      });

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
        })
      );

      render(<PoolDetailPage />);

      const input = await screen.findByPlaceholderText(/share a thought/i);
      fireEvent.change(input, { target: { value: 'New comment' } });
      fireEvent.click(screen.getByRole('button', { name: /post/i }));

      expect(await screen.findByText('New comment')).toBeInTheDocument();
      expect(mockCreatePoolComment).toHaveBeenCalledWith('404', {
        text: 'New comment',
      });

      resolveCreate({ ...mockComment, id: 'c2', text: 'New comment' });
      await waitFor(() => {
        expect(screen.getByText('New comment')).toBeInTheDocument();
      });
    });

    it('rolls back the optimistic comment when posting fails', async () => {
      mockWalletState.publicKey = 'GAUTHOR';
      mockCreatePoolComment.mockRejectedValue(new Error('network error'));

      render(<PoolDetailPage />);

      const input = await screen.findByPlaceholderText(/share a thought/i);
      fireEvent.change(input, { target: { value: 'Doomed comment' } });
      fireEvent.click(screen.getByRole('button', { name: /post/i }));

      await waitFor(() => {
        expect(screen.queryByText('Doomed comment')).not.toBeInTheDocument();
      });
    });

    it('disables posting when unauthenticated', async () => {
      mockWalletState.publicKey = null;

      render(<PoolDetailPage />);

      expect(
        await screen.findByText('Connect your wallet to join the discussion.')
      ).toBeInTheDocument();
      expect(mockCreatePoolComment).not.toHaveBeenCalled();
    });
  });
});
