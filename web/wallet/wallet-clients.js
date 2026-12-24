/**
 * Wallet clients for Ndi-Fi: one small interface over Freighter (Stellar /
 * Soroban) and wagmi (EVM), so UI such as <ndi-wallet-button> never talks to a
 * wallet SDK directly and tests can swap in a mock.
 *
 * ```js
 * import * as freighter from '@stellar/freighter-api';
 * import { connect, disconnect, getAccount } from '@wagmi/core';
 * import { injected } from '@wagmi/connectors';
 *
 * button.client = createFreighterClient(freighter);
 * // or
 * button.client = createWagmiClient({ connect, disconnect, getAccount }, wagmiConfig, injected());
 * ```
 *
 * @typedef {object} WalletAccount
 * @property {string} address
 * @property {string} network   e.g. 'TESTNET' or 'eip155:11155111'
 *
 * @typedef {object} WalletClient
 * @property {'stellar'|'evm'} kind
 * @property {string} name                       label shown in the UI
 * @property {() => Promise<WalletAccount>} connect
 * @property {() => Promise<void>} disconnect
 * @property {() => Promise<WalletAccount|null>} getAccount  null when not connected
 */

export class WalletError extends Error {
  /** @param {string} message @param {{ code?: string, cause?: unknown }} [options] */
  constructor(message, { code = 'wallet-error', cause } = {}) {
    super(message, { cause });
    this.name = 'WalletError';
    this.code = code;
  }
}

/** "GABC…WXYZ" / "0x1234…abcd" for display. */
export function shortenAddress(address, chars = 4) {
  const value = String(address ?? '');
  const head = value.startsWith('0x') ? chars + 2 : chars;
  if (value.length <= head + chars + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-chars)}`;
}

/**
 * Wraps the @stellar/freighter-api module (v2+ object-returning API:
 * isConnected, requestAccess, getAddress, getNetwork).
 *
 * @returns {WalletClient}
 */
export function createFreighterClient(api) {
  async function network() {
    const result = await api.getNetwork();
    if (result?.error) throw new WalletError(String(result.error), { code: 'network-unavailable' });
    return result?.network ?? 'UNKNOWN';
  }

  async function installed() {
    const result = await api.isConnected();
    return Boolean(result?.isConnected ?? result);
  }

  return Object.freeze({
    kind: 'stellar',
    name: 'Freighter',
    async connect() {
      if (!(await installed())) {
        throw new WalletError('Freighter is not installed. Install the Freighter extension and try again.', {
          code: 'wallet-not-installed',
        });
      }
      const access = await api.requestAccess();
      if (access?.error || !access?.address) {
        throw new WalletError('The connection request was rejected in Freighter.', {
          code: 'user-rejected',
          cause: access?.error,
        });
      }
      return { address: access.address, network: await network() };
    },
    async disconnect() {
      // Freighter has no programmatic disconnect: the dApp just forgets the account.
    },
    async getAccount() {
      if (!(await installed())) return null;
      const result = await api.getAddress();
      if (result?.error || !result?.address) return null;
      return { address: result.address, network: await network() };
    },
  });
}

/**
 * Wraps @wagmi/core actions (connect, disconnect, getAccount) bound to a
 * wagmi config and connector.
 *
 * @returns {WalletClient}
 */
export function createWagmiClient(actions, config, connector) {
  return Object.freeze({
    kind: 'evm',
    name: connector?.name ?? 'Browser wallet',
    async connect() {
      try {
        const result = await actions.connect(config, { connector });
        const address = result?.accounts?.[0];
        if (!address) throw new WalletError('The wallet returned no account.', { code: 'no-account' });
        return { address, network: `eip155:${result.chainId}` };
      } catch (error) {
        if (error instanceof WalletError) throw error;
        const rejected = error?.name === 'UserRejectedRequestError' || error?.code === 4001;
        throw new WalletError(
          rejected ? 'The connection request was rejected in your wallet.' : 'Could not connect to your wallet.',
          { code: rejected ? 'user-rejected' : 'wallet-error', cause: error },
        );
      }
    },
    async disconnect() {
      await actions.disconnect(config);
    },
    async getAccount() {
      const account = actions.getAccount(config);
      if (!account?.isConnected || !account.address) return null;
      return { address: account.address, network: `eip155:${account.chainId}` };
    },
  });
}
