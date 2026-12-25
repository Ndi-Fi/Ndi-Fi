import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateSettings, DEFAULT_SETTINGS } from '@/lib/settings';
import { renderWithProviders } from '@/test/render';
import {
  DEFAULT_TOAST_DURATION,
  MAX_TOASTS,
  useToast,
  type ToastContextValue,
  type ToastOptions,
} from './Toast';

let toast: ToastContextValue;
function Capture() {
  toast = useToast();
  return null;
}
const show = (options: ToastOptions) => act(() => void toast.showToast(options));
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  updateSettings(DEFAULT_SETTINGS);
  renderWithProviders(<Capture />);
});
afterEach(() => vi.useRealTimers());

describe('toasts', () => {
  it('stacks toasts and drops the oldest past the limit', () => {
    for (let i = 0; i <= MAX_TOASTS; i++) show({ title: `Toast ${i}` });
    expect(screen.getAllByRole('listitem')).toHaveLength(MAX_TOASTS);
    expect(screen.queryByText('Toast 0')).toBeNull();
  });

  it('closes by hand', () => {
    show({ title: 'Saved' });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Saved' }));
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('auto-dismisses everything except errors', () => {
    show({ title: 'Saved', type: 'success' });
    show({ title: 'Broken', type: 'error' });
    wait(DEFAULT_TOAST_DURATION);
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByText('Broken')).toBeTruthy();
  });

  it('stays open while hovered', () => {
    show({ title: 'Saved' });
    fireEvent.mouseEnter(screen.getByRole('listitem'));
    wait(DEFAULT_TOAST_DURATION * 2);
    expect(screen.getByText('Saved')).toBeTruthy();
    fireEvent.mouseLeave(screen.getByRole('listitem'));
    wait(DEFAULT_TOAST_DURATION);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('honours the auto-dismiss preference', () => {
    act(() => updateSettings({ autoDismissToasts: false }));
    show({ title: 'Saved' });
    wait(DEFAULT_TOAST_DURATION * 2);
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('replaces a toast with the same id', () => {
    show({ id: 'tx', title: 'Waiting', duration: null });
    show({ id: 'tx', title: 'Confirmed', type: 'success' });
    expect(screen.queryByText('Waiting')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('announces errors assertively and the rest politely', () => {
    show({ title: 'Saved', type: 'success' });
    show({ title: 'Broken', type: 'error' });
    const live = (text: string) =>
      screen.getByText(text).closest('[aria-live]')?.getAttribute('aria-live');
    expect(live('Saved')).toBe('polite');
    expect(live('Broken')).toBe('assertive');
    expect(screen.getByText('Error:')).toBeTruthy();
  });

  it('renders action links safely', () => {
    show({ title: 'Sent', action: { label: 'View', href: 'https://example.com/tx' } });
    const link = screen.getByRole('link', { name: 'View' });
    expect(link.getAttribute('href')).toBe('https://example.com/tx');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
});
