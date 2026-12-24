import { vi } from 'vitest';

export const STELLAR_ADDRESS = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';

/**
 * A stand-in for the @stellar/freighter-api module. Every function is a
 * vi.fn() so tests can assert calls or override one result.
 *
 * @param {{ installed?: boolean, connected?: boolean, reject?: boolean, network?: string }} [state]
 */
export function mockFreighterApi({ installed = true, connected = false, reject = false, network = 'TESTNET' } = {}) {
  return {
    isConnected: vi.fn(async () => ({ isConnected: installed })),
    requestAccess: vi.fn(async () =>
      reject ? { address: '', error: 'User declined access' } : { address: STELLAR_ADDRESS },
    ),
    getAddress: vi.fn(async () => (connected ? { address: STELLAR_ADDRESS } : { address: '' })),
    getNetwork: vi.fn(async () => ({ network, networkPassphrase: 'Test SDF Network ; September 2015' })),
  };
}
