import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  gasOverrides,
  getSettings,
  sanitizeSettings,
  SETTINGS_STORAGE_KEY,
  subscribeToSettings,
  updateSettings,
  validateGasFees,
} from './settings';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('settings store', () => {
  it('persists changes in localStorage and notifies subscribers', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToSettings(listener);
    updateSettings({ slippageBps: 100 });
    unsubscribe();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!).slippageBps).toBe(100);
    expect(getSettings().slippageBps).toBe(100);
  });

  it('returns a stable object until the stored value changes', () => {
    expect(getSettings()).toBe(getSettings());
  });

  it('falls back to defaults for corrupt data', () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, '{oops');
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps working in memory when localStorage is blocked', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    updateSettings({ slippageBps: 200 });
    expect(getSettings().slippageBps).toBe(200);
    setItem.mockRestore();
    updateSettings(DEFAULT_SETTINGS);
  });
});

describe('validation', () => {
  it('drops out-of-bounds fields but keeps valid ones', () => {
    expect(sanitizeSettings({ slippageBps: 9_999, autoDismissToasts: false })).toEqual({
      ...DEFAULT_SETTINGS,
      autoDismissToasts: false,
    });
  });

  it('never keeps custom gas mode with invalid fees', () => {
    const result = sanitizeSettings({ gasMode: 'custom', maxFeeGwei: '1', priorityFeeGwei: '2' });
    expect(result.gasMode).toBe('auto');
  });

  it.each([
    ['30', '1', null],
    ['0', '0', 'maxFee'],
    ['1001', '1', 'maxFee'],
    ['30', '101', 'priorityFee'],
    ['30', '', 'priorityFee'],
    ['1', '2', 'priorityAboveMax'],
  ])('max %s / priority %s -> %s', (max, priority, expected) =>
    expect(validateGasFees(max, priority)).toBe(expected),
  );
});

describe('gasOverrides', () => {
  it('leaves fees to the wallet in auto mode', () => {
    expect(gasOverrides(DEFAULT_SETTINGS)).toEqual({});
  });

  it('converts custom fees to wei', () => {
    expect(
      gasOverrides({
        ...DEFAULT_SETTINGS,
        gasMode: 'custom',
        maxFeeGwei: '30',
        priorityFeeGwei: '1.5',
      }),
    ).toEqual({ maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_500_000_000n });
  });
});
