/**
 * <ndi-wallet-button> — connect / disconnect button for Freighter or an EVM
 * wallet. The wallet itself is injected as a client (see
 * wallet/wallet-clients.js), so the component works with either chain and is
 * easy to test.
 *
 * ```html
 * <ndi-wallet-button></ndi-wallet-button>
 * <script type="module">
 *   import * as freighter from '@stellar/freighter-api';
 *   import { createFreighterClient } from './wallet/wallet-clients.js';
 *   document.querySelector('ndi-wallet-button').client = createFreighterClient(freighter);
 * </script>
 * ```
 *
 * Properties
 *   client    WalletClient (required before the button can connect)
 *   account   { address, network } or null (read-only)
 *
 * Events (bubbling, composed)
 *   ndi-wallet-connect     detail: { address, network }
 *   ndi-wallet-disconnect  detail: {}
 *   ndi-wallet-error       detail: { error }
 */

import { shortenAddress } from '../../wallet/wallet-clients.js';

export class NdiWalletButton extends HTMLElement {
  #client = null;
  #account = null;
  #busy = false;
  #error = '';
  #button = null;
  #status = null;

  get client() {
    return this.#client;
  }

  set client(value) {
    this.#client = value ?? null;
    this.#account = null;
    this.#error = '';
    this.#render();
    if (this.isConnected) this.#restore();
  }

  get account() {
    return this.#account;
  }

  connectedCallback() {
    if (!this.#button) this.#build();
    this.#render();
    this.#restore();
  }

  /** Connects when disconnected and disconnects when connected. */
  async toggle() {
    if (this.#busy) return;
    if (this.#account) await this.disconnect();
    else await this.connect();
  }

  async connect() {
    if (!this.#client) {
      this.#fail(new Error('No wallet is configured for this page.'));
      this.#render();
      return;
    }
    this.#busy = true;
    this.#error = '';
    this.#render();
    try {
      this.#account = await this.#client.connect();
      this.#emit('ndi-wallet-connect', { ...this.#account });
    } catch (error) {
      this.#fail(error);
    } finally {
      this.#busy = false;
      this.#render();
    }
  }

  async disconnect() {
    this.#busy = true;
    this.#render();
    try {
      await this.#client?.disconnect();
    } catch {
      // The local session is dropped regardless.
    }
    this.#account = null;
    this.#busy = false;
    this.#render();
    this.#emit('ndi-wallet-disconnect', {});
  }

  async #restore() {
    if (!this.#client || this.#account) return;
    const client = this.#client;
    try {
      const account = await client.getAccount();
      if (account && client === this.#client && !this.#account) {
        this.#account = account;
        this.#render();
      }
    } catch {
      // Not connected yet: nothing to restore.
    }
  }

  #fail(error) {
    this.#error = error?.message || 'Could not connect to your wallet.';
    this.#emit('ndi-wallet-error', { error });
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
  }

  #build() {
    const doc = this.ownerDocument;
    this.#button = doc.createElement('button');
    this.#button.type = 'button';
    this.#button.className = 'ndi-wallet-button';
    this.#button.addEventListener('click', () => this.toggle());

    this.#status = doc.createElement('p');
    this.#status.className = 'ndi-wallet-button__error';
    this.#status.setAttribute('role', 'alert');

    this.append(this.#button, this.#status);
  }

  #render() {
    if (!this.#button) return;
    const name = this.#client?.name ?? 'wallet';
    const button = this.#button;

    if (this.#busy) {
      button.textContent = this.#account ? 'Disconnecting…' : 'Connecting…';
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
    } else if (this.#account) {
      button.textContent = shortenAddress(this.#account.address);
      button.setAttribute('aria-label', `Disconnect ${name} (${this.#account.address})`);
      button.removeAttribute('aria-busy');
      button.disabled = false;
    } else {
      button.textContent = 'Connect wallet';
      button.setAttribute('aria-label', `Connect ${name}`);
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
    if (this.#busy) button.removeAttribute('aria-label');

    this.#status.textContent = this.#error;
    this.#status.hidden = !this.#error;
    this.toggleAttribute('connected', Boolean(this.#account));
  }
}

if (!customElements.get('ndi-wallet-button')) {
  customElements.define('ndi-wallet-button', NdiWalletButton);
}
