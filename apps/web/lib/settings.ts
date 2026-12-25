/** User preferences, persisted in localStorage. React code reads them with `useSettings`. */

import { parseGwei } from 'viem';
import { DEFAULT_SLIPPAGE_BPS, isValidSlippageBps } from './slippage';

export const SETTINGS_STORAGE_KEY = 'ndi-fi:settings';

export type GasMode = 'auto' | 'custom';

export interface Settings {
  slippageBps: number;
  /** 'auto' lets the wallet choose fees; 'custom' sends the two values below. */
  gasMode: GasMode;
  /** Gwei, as decimal strings so no precision is lost. */
  maxFeeGwei: string;
  priorityFeeGwei: string;
  /** When false, notifications stay until dismissed. */
  autoDismissToasts: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  slippageBps: DEFAULT_SLIPPAGE_BPS,
  gasMode: 'auto',
  maxFeeGwei: '50',
  priorityFeeGwei: '1',
  autoDismissToasts: true,
});

export const GAS_BOUNDS = Object.freeze({
  maxFee: Object.freeze({ min: 0.01, max: 1_000 }),
  priorityFee: Object.freeze({ min: 0, max: 100 }),
});

export type GasFeeError = 'maxFee' | 'priorityFee' | 'priorityAboveMax';

function inBounds(value: unknown, { min, max }: { min: number; max: number }): value is string {
  // At most 9 decimals: 1 gwei is 1e9 wei.
  if (typeof value !== 'string' || !/^\d{1,4}(\.\d{1,9})?$/.test(value)) return false;
  return Number(value) >= min && Number(value) <= max;
}

/** Returns the first problem with a pair of custom fees, or null when they are valid. */
export function validateGasFees(maxFee: unknown, priorityFee: unknown): GasFeeError | null {
  if (!inBounds(maxFee, GAS_BOUNDS.maxFee)) return 'maxFee';
  if (!inBounds(priorityFee, GAS_BOUNDS.priorityFee)) return 'priorityFee';
  if (parseGwei(priorityFee) > parseGwei(maxFee)) return 'priorityAboveMax';
  return null;
}

/** Keeps the valid fields of untrusted stored data and defaults the rest. */
export function sanitizeSettings(value: unknown): Settings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Settings>;
  const validGas = validateGasFees(v.maxFeeGwei, v.priorityFeeGwei) === null;
  return {
    slippageBps: isValidSlippageBps(v.slippageBps) ? v.slippageBps : DEFAULT_SETTINGS.slippageBps,
    gasMode: validGas && v.gasMode === 'custom' ? 'custom' : 'auto',
    maxFeeGwei: validGas ? v.maxFeeGwei! : DEFAULT_SETTINGS.maxFeeGwei,
    priorityFeeGwei: validGas ? v.priorityFeeGwei! : DEFAULT_SETTINGS.priorityFeeGwei,
    autoDismissToasts:
      typeof v.autoDismissToasts === 'boolean'
        ? v.autoDismissToasts
        : DEFAULT_SETTINGS.autoDismissToasts,
  };
}

/** Fee fields to spread into a `writeContract` call. */
export function gasOverrides(settings: Settings): {
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
} {
  if (settings.gasMode !== 'custom') return {};
  return {
    maxFeePerGas: parseGwei(settings.maxFeeGwei),
    maxPriorityFeePerGas: parseGwei(settings.priorityFeeGwei),
  };
}

const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cached: Settings = DEFAULT_SETTINGS;
/** Used instead of localStorage when it is blocked or full. */
let memoryRaw: string | null = null;

function readRaw(): string | null {
  if (memoryRaw !== null) return memoryRaw;
  try {
    return localStorage.getItem(SETTINGS_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Current settings. Returns the same object until they change. */
export function getSettings(): Settings {
  const raw = readRaw();
  if (raw === cachedRaw) return cached;
  let parsed: unknown = null;
  try {
    parsed = raw === null ? null : JSON.parse(raw);
  } catch {
    // Corrupt data: fall back to defaults.
  }
  cachedRaw = raw;
  cached = sanitizeSettings(parsed);
  return cached;
}

export function updateSettings(patch: Partial<Settings>): void {
  const raw = JSON.stringify(sanitizeSettings({ ...getSettings(), ...patch }));
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, raw);
    memoryRaw = null;
  } catch {
    memoryRaw = raw;
  }
  listeners.forEach((listener) => listener());
}

export function subscribeToSettings(listener: () => void): () => void {
  listeners.add(listener);
  // Fires for changes made in other tabs.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
