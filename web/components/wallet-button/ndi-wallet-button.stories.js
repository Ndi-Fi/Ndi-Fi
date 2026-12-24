import './ndi-wallet-button.js';
import { createFreighterClient } from '../../wallet/wallet-clients.js';

const ADDRESS = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** In-memory Freighter stand-in so stories need no browser extension. */
function fakeFreighter({ installed = true, connected = false, reject = false, delay = 600 } = {}) {
  let address = connected ? ADDRESS : '';
  return createFreighterClient({
    isConnected: async () => ({ isConnected: installed }),
    requestAccess: async () => {
      await wait(delay);
      if (reject) return { address: '', error: 'User declined access' };
      address = ADDRESS;
      return { address };
    },
    getAddress: async () => ({ address }),
    getNetwork: async () => ({ network: 'TESTNET' }),
  });
}

export default {
  title: 'Wallet/Wallet button',
  component: 'ndi-wallet-button',
  render: (args) => {
    const el = document.createElement('ndi-wallet-button');
    el.client = fakeFreighter(args);
    return el;
  },
};

export const Disconnected = {};
export const Connected = { args: { connected: true } };
export const NotInstalled = { args: { installed: false } };
export const Rejected = { args: { reject: true } };
