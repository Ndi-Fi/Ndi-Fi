import { vi } from 'vitest';

export const EVM_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';

/**
 * Stand-ins for the @wagmi/core actions the wallet client uses, plus a
 * config and connector. `getAccount` reflects connect/disconnect calls.
 *
 * @param {{ chainId?: number, reject?: boolean, connected?: boolean }} [state]
 */
export function mockWagmi({ chainId = 11155111, reject = false, connected = false } = {}) {
  let isConnected = connected;
  const actions = {
    connect: vi.fn(async () => {
      if (reject) {
        const error = new Error('User rejected the request.');
        error.name = 'UserRejectedRequestError';
        throw error;
      }
      isConnected = true;
      return { accounts: [EVM_ADDRESS], chainId };
    }),
    disconnect: vi.fn(async () => {
      isConnected = false;
    }),
    getAccount: vi.fn(() =>
      isConnected ? { address: EVM_ADDRESS, chainId, isConnected: true } : { address: undefined, isConnected: false },
    ),
  };
  return { actions, config: { chains: [{ id: chainId }] }, connector: { id: 'injected', name: 'MetaMask' } };
}
