import { useQuery } from '@tanstack/react-query';
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { EmptyState } from './EmptyState';
import { ErrorBoundary } from './ErrorBoundary';
import { ErrorState } from './ErrorState';
import { SkeletonCards, SkeletonTable } from './Skeleton';

describe('skeletons', () => {
  it('announces loading once and renders the requested cards', () => {
    renderWithProviders(<SkeletonCards label="Loading position" count={3} />);
    expect(screen.getByRole('status').textContent).toBe('Loading position');
    expect(screen.getAllByTestId('skeleton-card')).toHaveLength(3);
  });

  it('renders the requested table rows', () => {
    renderWithProviders(<SkeletonTable label="Loading loans" rows={4} columns={2} />);
    expect(screen.getAllByTestId('skeleton-row')).toHaveLength(4);
  });
});

it('EmptyState shows its call to action', () => {
  const onClick = vi.fn();
  renderWithProviders(
    <EmptyState title="No loans" action={<button onClick={onClick}>Borrow</button>} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Borrow' }));
  expect(screen.getByText('No loans')).toBeTruthy();
  expect(onClick).toHaveBeenCalled();
});

it('ErrorState disables retry while retrying', () => {
  renderWithProviders(<ErrorState onRetry={() => {}} isRetrying />);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retrying…' }).disabled).toBe(true);
});

it('ErrorBoundary catches a failed read and recovers on retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const read = vi.fn().mockRejectedValueOnce(new Error('rpc down')).mockResolvedValue('42 DAI');
  function Balance() {
    const { data } = useQuery({ queryKey: ['balance'], queryFn: read, throwOnError: true });
    return <p>{data ?? 'loading'}</p>;
  }
  renderWithProviders(
    <ErrorBoundary>
      <Balance />
    </ErrorBoundary>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('42 DAI')).toBeTruthy();
});
