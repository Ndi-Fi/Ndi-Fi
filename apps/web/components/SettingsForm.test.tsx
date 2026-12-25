import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, getSettings, updateSettings } from '@/lib/settings';
import { renderWithProviders } from '@/test/render';
import { SettingsForm } from './SettingsForm';

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  updateSettings(DEFAULT_SETTINGS);
  renderWithProviders(<SettingsForm />);
});

it('saves a preset', () => {
  fireEvent.click(screen.getByRole('radio', { name: '1%' }));
  expect(getSettings().slippageBps).toBe(100);
});

it('saves a valid custom slippage and rejects one out of bounds', () => {
  type('Custom tolerance (%)', '0.75');
  expect(getSettings().slippageBps).toBe(75);
  type('Custom tolerance (%)', '60');
  expect(getSettings().slippageBps).toBe(75);
  expect(screen.getByRole('alert').textContent).toContain('0.01 to 10');
});

it('warns about a high tolerance', () => {
  type('Custom tolerance (%)', '5');
  expect(screen.getByText(/High tolerance/)).toBeTruthy();
});

it('saves custom gas fees only when both are valid', () => {
  fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
  type('Max fee (gwei)', '20');
  expect(getSettings()).toMatchObject({ gasMode: 'custom', maxFeeGwei: '20' });
  type('Priority fee (gwei)', '25');
  expect(getSettings().priorityFeeGwei).toBe('1');
  expect(screen.getByRole('alert').textContent).toContain('cannot exceed');
});

it('resets to defaults', () => {
  type('Custom tolerance (%)', '3');
  fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
  expect(getSettings()).toEqual(DEFAULT_SETTINGS);
  expect(screen.getByLabelText<HTMLInputElement>('Custom tolerance (%)').value).toBe('');
});
