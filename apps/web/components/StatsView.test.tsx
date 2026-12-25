import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProtocolStats } from '@/lib/stats';
import { renderWithProviders } from '@/test/render';
import { StatsView } from './StatsView';

const stats = (patch: Partial<ProtocolStats> = {}): ProtocolStats => ({
  network: 'Sepolia',
  isConfigured: true,
  fetchedAt: Date.now(),
  token: { symbol: 'DAI', decimals: 18 },
  tvl: (1_500n * 10n ** 18n).toString(),
  totalBorrowed: '0',
  totalStaked: '0',
  borrowAprBps: 425,
  stakingAprBps: 1_200,
  ...patch,
});
const outage = {
  tvl: null,
  totalBorrowed: null,
  totalStaked: null,
  borrowAprBps: null,
  stakingAprBps: null,
};

afterEach(() => vi.unstubAllGlobals());

it('shows server data without fetching', () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  renderWithProviders(<StatsView initialStats={stats()} />);
  expect(screen.getByText('1,500 DAI')).toBeTruthy();
  expect(screen.getByText('4.25%')).toBeTruthy();
  expect(screen.getByText('12.00%')).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('refreshes data that is out of date', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(stats({ borrowAprBps: 500 }))));
  renderWithProviders(<StatsView initialStats={stats({ fetchedAt: Date.now() - 120_000 })} />);
  expect(await screen.findByText('5.00%')).toBeTruthy();
});

it('marks a missing metric and keeps the others', () => {
  renderWithProviders(<StatsView initialStats={stats({ totalStaked: null })} />);
  expect(screen.getAllByText('Unavailable')).toHaveLength(1);
  expect(screen.getByText('1,500 DAI')).toBeTruthy();
});

it('offers a retry when everything is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(stats())));
  renderWithProviders(<StatsView initialStats={stats(outage)} />);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('1,500 DAI')).toBeTruthy();
});

it('keeps the last figures when a refresh fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  renderWithProviders(<StatsView initialStats={stats({ fetchedAt: Date.now() - 120_000 })} />);
  expect(await screen.findByText('Could not refresh')).toBeTruthy();
  expect(screen.getByText('1,500 DAI')).toBeTruthy();
});

it('shows the empty state when no contract is configured', () => {
  renderWithProviders(<StatsView initialStats={stats({ ...outage, isConfigured: false })} />);
  expect(screen.getByText('No stats yet')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to home' })).toBeTruthy();
});
