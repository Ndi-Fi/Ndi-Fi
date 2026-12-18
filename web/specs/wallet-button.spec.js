import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import '../components/wallet-button/ndi-wallet-button.js';
import { createFreighterClient, createWagmiClient, shortenAddress } from '../wallet/wallet-clients.js';
import { mockFreighterApi, STELLAR_ADDRESS } from './mocks/freighter.js';
import { mockWagmi, EVM_ADDRESS } from './mocks/wagmi.js';

function mount(client) {
  const el = document.createElement('ndi-wallet-button');
  document.body.append(el);
  el.client = client;
  return el;
}

describe('<ndi-wallet-button> with Freighter', () => {
  it('connects and shows the shortened address', async () => {
    const api = mockFreighterApi();
    const el = mount(createFreighterClient(api));
    const onConnect = vi.fn();
    el.addEventListener('ndi-wallet-connect', (e) => onConnect(e.detail));

    await userEvent.click(await screen.findByRole('button', { name: 'Connect Freighter' }));

    expect(await screen.findByRole('button', { name: `Disconnect Freighter (${STELLAR_ADDRESS})` }))
      .toHaveTextContent(shortenAddress(STELLAR_ADDRESS));
    expect(api.requestAccess).toHaveBeenCalledOnce();
    expect(onConnect).toHaveBeenCalledWith({ address: STELLAR_ADDRESS, network: 'TESTNET' });
    expect(el).toHaveAttribute('connected');
  });

  it('shows a busy state while connecting', async () => {
    const api = mockFreighterApi();
    let release;
    api.requestAccess.mockImplementationOnce(() => new Promise((r) => { release = () => r({ address: STELLAR_ADDRESS }); }));
    mount(createFreighterClient(api));

    await userEvent.click(screen.getByRole('button', { name: 'Connect Freighter' }));
    const busy = await screen.findByRole('button', { name: 'Connecting…' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    release();
    await screen.findByRole('button', { name: /Disconnect Freighter/ });
  });

  it('explains when Freighter is not installed', async () => {
    const el = mount(createFreighterClient(mockFreighterApi({ installed: false })));
    const onError = vi.fn();
    el.addEventListener('ndi-wallet-error', onError);

    await userEvent.click(screen.getByRole('button', { name: 'Connect Freighter' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Freighter is not installed');
    expect(onError).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Connect Freighter' })).toBeEnabled();
  });

  it('reports a rejected connection request', async () => {
    mount(createFreighterClient(mockFreighterApi({ reject: true })));
    await userEvent.click(screen.getByRole('button', { name: 'Connect Freighter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('rejected in Freighter');
  });

  it('restores an existing session on mount', async () => {
    mount(createFreighterClient(mockFreighterApi({ connected: true })));
    expect(await screen.findByRole('button', { name: /Disconnect Freighter/ })).toBeInTheDocument();
  });

  it('disconnects', async () => {
    const el = mount(createFreighterClient(mockFreighterApi({ connected: true })));
    const onDisconnect = vi.fn();
    el.addEventListener('ndi-wallet-disconnect', onDisconnect);

    await userEvent.click(await screen.findByRole('button', { name: /Disconnect Freighter/ }));

    expect(await screen.findByRole('button', { name: 'Connect Freighter' })).toBeInTheDocument();
    expect(onDisconnect).toHaveBeenCalledOnce();
    expect(el.account).toBeNull();
  });
});

describe('<ndi-wallet-button> with wagmi', () => {
  it('connects through the wagmi connect action', async () => {
    const { actions, config, connector } = mockWagmi();
    mount(createWagmiClient(actions, config, connector));

    await userEvent.click(screen.getByRole('button', { name: 'Connect MetaMask' }));

    expect(await screen.findByRole('button', { name: `Disconnect MetaMask (${EVM_ADDRESS})` })).toHaveTextContent('0x5290…9EE7');
    expect(actions.connect).toHaveBeenCalledWith(config, { connector });
  });

  it('disconnects through the wagmi disconnect action', async () => {
    const { actions, config, connector } = mockWagmi({ connected: true });
    mount(createWagmiClient(actions, config, connector));

    await userEvent.click(await screen.findByRole('button', { name: /Disconnect MetaMask/ }));

    await screen.findByRole('button', { name: 'Connect MetaMask' });
    expect(actions.disconnect).toHaveBeenCalledWith(config);
  });

  it('maps a user rejection to a friendly message', async () => {
    const { actions, config, connector } = mockWagmi({ reject: true });
    mount(createWagmiClient(actions, config, connector));
    await userEvent.click(screen.getByRole('button', { name: 'Connect MetaMask' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('rejected in your wallet');
  });
});

describe('<ndi-wallet-button> without a client', () => {
  it('shows an error instead of throwing', async () => {
    const el = document.createElement('ndi-wallet-button');
    document.body.append(el);
    await userEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No wallet is configured'));
  });
});
