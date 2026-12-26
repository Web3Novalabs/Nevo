import React from 'react';
import { render, screen } from '@testing-library/react';
import NotFound from '@/app/not-found';
import PoolNotFound from '@/app/pools/[id]/not-found';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

describe('not-found pages', () => {
  it('renders the global 404 with links to Home and Browse Pools', () => {
    render(<NotFound />);
    expect(screen.getByText('Page not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go Home' })).toHaveAttribute(
      'href',
      '/'
    );
    expect(screen.getByRole('link', { name: 'Browse Pools' })).toHaveAttribute(
      'href',
      '/pools'
    );
  });

  it('renders the pool 404 message', () => {
    render(<PoolNotFound />);
    expect(screen.getByText("This pool doesn't exist")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse Pools' })).toHaveAttribute(
      'href',
      '/pools'
    );
  });
});
