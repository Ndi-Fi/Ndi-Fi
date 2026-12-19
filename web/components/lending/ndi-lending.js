/**
 * <ndi-lending> — Lending deposit/withdraw screen.
 *
 * Issue #94 — Implement the Lending deposit/withdraw UI against NdiFiVault
 *
 * Features:
 * - Tabs to switch between Deposit and Withdraw actions.
 * - Amount input with MAX button.
 * - Slippage preset buttons (0.1 %, 0.5 %, 1 %).
 * - Displays current share balance and share price (passed via attributes).
 * - Calls `deposit` or `redeem` via a wagmi-compatible hook injected as a
 *   property (`this.onSubmit`).
 * - Shows pending/receipt states and translates revert errors.
 *
 * @fires ndi-lending:submit  - detail: { action, amount, slippageBps }
 *
 * @example
 * <ndi-lending
 *   share-balance="1234.56"
 *   share-price="1.000425"
 *   asset-symbol="USDC"
 * ></ndi-lending>
 */

import {
  LENDING_ACTIONS,
  DEFAULT_SLIPPAGE_BPS,
  validateLendingForm,
  translateRevertError,
} from './lending-config.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

const SLIPPAGE_PRESETS = [
  { label: '0.1%', bps: 10 },
  { label: '0.5%', bps: DEFAULT_SLIPPAGE_BPS },
  { label: '1%', bps: 100 },
];

export class NdiLending extends HTMLElement {
  static get observedAttributes() {
    return ['share-balance', 'share-price', 'asset-symbol', 'disabled'];
  }

  #action = LENDING_ACTIONS.DEPOSIT;
  #amount = '';
  #slippageBps = DEFAULT_SLIPPAGE_BPS;
  #pending = false;
  #receiptTx = null;
  #error = '';

  /**
   * Optional async callback for submitting a transaction.
   * Signature: ({ action, amount, slippageBps }) => Promise<{ txHash: string }>
   * When not set the component fires `ndi-lending:submit` instead.
   *
   * @type {((params: { action: string, amount: string, slippageBps: number }) => Promise<{ txHash: string }>) | null}
   */
  onSubmit = null;

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL('./ndi-lending.css', import.meta.url).href;
    const wrap = document.createElement('div');
    wrap.setAttribute('data-root', '');
    root.append(sheet, wrap);
  }

  connectedCallback() {
    this.#render();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (oldVal !== newVal && this.isConnected) this.#render();
  }

  // ── Private ────────────────────────────────────────────────────────────────

  get #root() {
    return this.shadowRoot?.querySelector('[data-root]') ?? null;
  }

  #render() {
    const root = this.#root;
    if (!root) return;

    const shareBalance = this.getAttribute('share-balance') ?? '—';
    const sharePrice = this.getAttribute('share-price') ?? '—';
    const symbol = this.getAttribute('asset-symbol') ?? 'Token';
    const isDisabled = this.hasAttribute('disabled') || this.#pending;
    const { valid } = this.#amount
      ? validateLendingForm({ action: this.#action, amount: this.#amount, slippageBps: this.#slippageBps })
      : { valid: false };

    const isDeposit = this.#action === LENDING_ACTIONS.DEPOSIT;
    const submitLabel = this.#pending
      ? 'Waiting for wallet…'
      : isDeposit
      ? 'Deposit'
      : 'Withdraw';

    root.innerHTML = `
      <section class="ndi-lending" aria-label="${esc(isDeposit ? 'Deposit' : 'Withdraw')} form">

        <div class="ndi-lending__tabs" role="tablist" aria-label="Action">
          <button
            class="ndi-lending__tab"
            role="tab"
            aria-selected="${this.#action === LENDING_ACTIONS.DEPOSIT}"
            data-action="${LENDING_ACTIONS.DEPOSIT}"
          >Deposit</button>
          <button
            class="ndi-lending__tab"
            role="tab"
            aria-selected="${this.#action === LENDING_ACTIONS.WITHDRAW}"
            data-action="${LENDING_ACTIONS.WITHDRAW}"
          >Withdraw</button>
        </div>

        <div class="ndi-lending__amount-row">
          <label class="ndi-lending__label" for="lending-amount">
            ${esc(isDeposit ? 'Deposit amount' : 'Withdraw amount')} (${esc(symbol)})
          </label>
          <div class="ndi-lending__amount-input-wrap">
            <input
              class="ndi-lending__amount-input"
              id="lending-amount"
              type="text"
              inputmode="decimal"
              placeholder="0.00"
              value="${esc(this.#amount)}"
              autocomplete="off"
              spellcheck="false"
              ${isDisabled ? 'disabled' : ''}
              aria-label="Amount in ${esc(symbol)}"
            />
            <button
              class="ndi-lending__max-btn"
              type="button"
              aria-label="Set maximum ${esc(isDeposit ? 'deposit' : 'withdraw')} amount"
              ${isDisabled ? 'disabled' : ''}
              data-max
            >MAX</button>
          </div>
        </div>

        <div class="ndi-lending__slippage-row">
          <span>Slippage tolerance</span>
          <div class="ndi-lending__slippage-controls" role="group" aria-label="Slippage presets">
            ${SLIPPAGE_PRESETS.map(
              (p) =>
                `<button
                  class="ndi-lending__slippage-preset"
                  type="button"
                  aria-pressed="${this.#slippageBps === p.bps}"
                  data-slippage="${p.bps}"
                >${esc(p.label)}</button>`,
            ).join('')}
          </div>
        </div>

        <div class="ndi-lending__info-row">
          <span>Share balance</span>
          <span class="ndi-lending__info-value">${esc(shareBalance)}</span>
        </div>
        <div class="ndi-lending__info-row">
          <span>Share price</span>
          <span class="ndi-lending__info-value">${esc(sharePrice)} ${esc(symbol)}/share</span>
        </div>

        <p class="ndi-lending__error" role="alert" aria-live="polite">${esc(this.#error)}</p>

        ${
          this.#receiptTx
            ? `<p class="ndi-lending__receipt">
                ✓ Transaction submitted:
                <span data-tx-hash>${esc(this.#receiptTx)}</span>
               </p>`
            : ''
        }

        <button
          class="ndi-lending__submit"
          type="button"
          data-pending="${this.#pending}"
          ?disabled="${isDisabled || !valid}"
          ${isDisabled || !valid ? 'disabled' : ''}
          aria-disabled="${isDisabled || !valid}"
          aria-busy="${this.#pending}"
        >${esc(submitLabel)}</button>

      </section>`;

    this.#bindEvents();
  }

  #bindEvents() {
    const root = this.#root;
    if (!root) return;

    // Tab switching
    root.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-action');
        if (action && action !== this.#action) {
          this.#action = action;
          this.#amount = '';
          this.#error = '';
          this.#receiptTx = null;
          this.#render();
        }
      });
    });

    // Amount input
    const amountInput = root.querySelector('.ndi-lending__amount-input');
    if (amountInput) {
      amountInput.addEventListener('input', () => {
        this.#amount = amountInput.value;
        this.#error = '';
        this.#receiptTx = null;
        this.#render();
      });
    }

    // MAX button — dispatches ndi-lending:max for the host to fill in wallet balance
    root.querySelector('[data-max]')?.addEventListener('click', () => {
      this.dispatchEvent(
        new CustomEvent('ndi-lending:max', { bubbles: true, composed: true, detail: { action: this.#action } }),
      );
    });

    // Slippage presets
    root.querySelectorAll('[data-slippage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.#slippageBps = Number(btn.getAttribute('data-slippage'));
        this.#render();
      });
    });

    // Submit
    root.querySelector('.ndi-lending__submit')?.addEventListener('click', async () => {
      const { valid, error } = validateLendingForm({
        action: this.#action,
        amount: this.#amount,
        slippageBps: this.#slippageBps,
      });
      if (!valid) {
        this.#error = error;
        this.#render();
        return;
      }

      const params = { action: this.#action, amount: this.#amount, slippageBps: this.#slippageBps };

      if (typeof this.onSubmit !== 'function') {
        this.dispatchEvent(
          new CustomEvent('ndi-lending:submit', { bubbles: true, composed: true, detail: params }),
        );
        return;
      }

      this.#pending = true;
      this.#error = '';
      this.#receiptTx = null;
      this.#render();

      try {
        const result = await this.onSubmit(params);
        this.#receiptTx = result?.txHash ?? null;
        this.#amount = '';
      } catch (err) {
        this.#error = translateRevertError(
          err?.shortMessage ?? err?.message ?? String(err),
        );
      } finally {
        this.#pending = false;
        this.#render();
      }
    });
  }
}

if (!customElements.get('ndi-lending')) {
  customElements.define('ndi-lending', NdiLending);
}

export default NdiLending;
