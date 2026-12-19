/**
 * <ndi-borrow> — Borrow screen against NdiFiLending.
 *
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 *
 * Features:
 * - Collateral token selector.
 * - Collateral and borrow amount inputs.
 * - Displays estimated health factor (colour-coded) and liquidation price.
 * - Shows origination fee from parent context (attribute `origination-fee-pct`).
 * - Submit is disabled when health factor ≤ MIN_SAFE_HEALTH_FACTOR.
 * - Calls `this.onSubmit` or fires `ndi-borrow:submit`.
 * - Translates contract revert messages to user-readable errors.
 *
 * @fires ndi-borrow:submit  - detail: { collateralSymbol, collateralAmount, borrowAmount }
 *
 * @example
 * <ndi-borrow
 *   borrow-token="USDC"
 *   liquidation-threshold="0.8"
 *   origination-fee-pct="0.1"
 * ></ndi-borrow>
 */

import {
  DEFAULT_COLLATERAL_TOKENS,
  validateBorrowForm,
  estimateHealthFactor,
  computeLiquidationPrice,
  formatHealthFactor,
  translateBorrowError,
  isBorrowEnabled,
  MIN_SAFE_HEALTH_FACTOR,
} from './borrow-config.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

/**
 * Assign a colour band to a health factor for ARIA/CSS data attributes.
 * @param {number | null} hf
 * @returns {'safe' | 'warn' | 'danger' | 'unknown'}
 */
function hfBand(hf) {
  if (hf === null || !Number.isFinite(hf)) return 'unknown';
  if (hf > 2) return 'safe';
  if (hf > MIN_SAFE_HEALTH_FACTOR) return 'warn';
  return 'danger';
}

export class NdiBorrow extends HTMLElement {
  static get observedAttributes() {
    return [
      'borrow-token',
      'liquidation-threshold',
      'origination-fee-pct',
      'collateral-price-usd',
      'disabled',
    ];
  }

  #collateralSymbol = DEFAULT_COLLATERAL_TOKENS[0].symbol;
  #collateralAmount = '';
  #borrowAmount = '';
  #pending = false;
  #receiptTx = null;
  #error = '';

  /**
   * Optional async callback for submitting a borrow transaction.
   * Signature: ({ collateralSymbol, collateralAmount, borrowAmount }) => Promise<{ txHash: string }>
   *
   * @type {((p: { collateralSymbol: string, collateralAmount: string, borrowAmount: string }) => Promise<{ txHash: string }>) | null}
   */
  onSubmit = null;

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL('./ndi-borrow.css', import.meta.url).href;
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

  #computeMetrics() {
    const liquidationThreshold = Number(this.getAttribute('liquidation-threshold') ?? '0.8');
    const collateralPriceUsd = Number(this.getAttribute('collateral-price-usd') ?? '0');
    const collateral = Number(this.#collateralAmount);
    const borrow = Number(this.#borrowAmount);

    if (!collateral || !borrow || !collateralPriceUsd) {
      return { healthFactor: null, liquidationPrice: null };
    }

    const collateralValue = collateral * collateralPriceUsd;
    const healthFactor = estimateHealthFactor({ collateralValue, debtValue: borrow, liquidationThreshold });
    const liquidationPrice = computeLiquidationPrice({
      debtValue: borrow,
      collateralAmount: collateral,
      liquidationThreshold,
    });

    return { healthFactor, liquidationPrice };
  }

  #render() {
    const root = this.#root;
    if (!root) return;

    const borrowToken = this.getAttribute('borrow-token') ?? 'USDC';
    const originationFeePct = Number(this.getAttribute('origination-fee-pct') ?? '0');
    const isDisabled = this.hasAttribute('disabled') || this.#pending;

    const { healthFactor, liquidationPrice } = this.#computeMetrics();
    const enabled = !isDisabled && isBorrowEnabled({
      healthFactor,
      borrowAmount: this.#borrowAmount,
      collateralAmount: this.#collateralAmount,
    });

    const hfDisplay = formatHealthFactor(healthFactor);
    const liqDisplay = liquidationPrice !== null ? `$${liquidationPrice.toFixed(2)}` : '—';
    const feeDisplay = originationFeePct > 0 ? `${originationFeePct}%` : '—';
    const band = hfBand(healthFactor);

    root.innerHTML = `
      <section class="ndi-borrow" aria-label="Borrow form">

        <div>
          <label class="ndi-borrow__label" for="borrow-collateral-token">
            Collateral token
          </label>
          <select
            class="ndi-borrow__select"
            id="borrow-collateral-token"
            ${isDisabled ? 'disabled' : ''}
            aria-label="Select collateral token"
          >
            ${DEFAULT_COLLATERAL_TOKENS.map(
              (t) =>
                `<option value="${esc(t.symbol)}" ${t.symbol === this.#collateralSymbol ? 'selected' : ''}>
                  ${esc(t.label)} (${esc(t.symbol)})
                </option>`,
            ).join('')}
          </select>
        </div>

        <div>
          <label class="ndi-borrow__label" for="borrow-collateral-amount">
            Collateral amount (${esc(this.#collateralSymbol)})
          </label>
          <div class="ndi-borrow__amount-wrap">
            <input
              class="ndi-borrow__amount-input"
              id="borrow-collateral-amount"
              type="text"
              inputmode="decimal"
              placeholder="0.00"
              value="${esc(this.#collateralAmount)}"
              autocomplete="off"
              spellcheck="false"
              ${isDisabled ? 'disabled' : ''}
              aria-label="Collateral amount in ${esc(this.#collateralSymbol)}"
            />
          </div>
        </div>

        <div>
          <label class="ndi-borrow__label" for="borrow-amount">
            Borrow amount (${esc(borrowToken)})
          </label>
          <div class="ndi-borrow__amount-wrap">
            <input
              class="ndi-borrow__amount-input"
              id="borrow-amount"
              type="text"
              inputmode="decimal"
              placeholder="0.00"
              value="${esc(this.#borrowAmount)}"
              autocomplete="off"
              spellcheck="false"
              ${isDisabled ? 'disabled' : ''}
              aria-label="Borrow amount in ${esc(borrowToken)}"
            />
          </div>
        </div>

        <div class="ndi-borrow__info-grid" aria-label="Position summary">
          <div class="ndi-borrow__info-cell">
            <span class="ndi-borrow__info-label">Health factor</span>
            <span
              class="ndi-borrow__info-value"
              data-hf="${band}"
              data-testid="health-factor"
              aria-label="Health factor: ${esc(hfDisplay)}"
            >${esc(hfDisplay)}</span>
          </div>
          <div class="ndi-borrow__info-cell">
            <span class="ndi-borrow__info-label">Liquidation price</span>
            <span class="ndi-borrow__info-value" data-testid="liquidation-price">${esc(liqDisplay)}</span>
          </div>
          <div class="ndi-borrow__info-cell">
            <span class="ndi-borrow__info-label">Origination fee</span>
            <span class="ndi-borrow__info-value">${esc(feeDisplay)}</span>
          </div>
          <div class="ndi-borrow__info-cell">
            <span class="ndi-borrow__info-label">Borrow token</span>
            <span class="ndi-borrow__info-value">${esc(borrowToken)}</span>
          </div>
        </div>

        <p class="ndi-borrow__error" role="alert" aria-live="polite">${esc(this.#error)}</p>

        ${
          this.#receiptTx
            ? `<p class="ndi-borrow__receipt">
                ✓ Borrow submitted:
                <span data-tx-hash>${esc(this.#receiptTx)}</span>
               </p>`
            : ''
        }

        <button
          class="ndi-borrow__submit"
          type="button"
          data-pending="${this.#pending}"
          ${!enabled ? 'disabled' : ''}
          aria-disabled="${!enabled}"
          aria-busy="${this.#pending}"
        >${esc(this.#pending ? 'Waiting for wallet…' : 'Borrow')}</button>

      </section>`;

    this.#bindEvents();
  }

  #bindEvents() {
    const root = this.#root;
    if (!root) return;

    // Collateral token select
    root.querySelector('.ndi-borrow__select')?.addEventListener('change', (e) => {
      this.#collateralSymbol = e.target.value;
      this.#error = '';
      this.#render();
    });

    // Collateral amount input
    root.querySelector('#borrow-collateral-amount')?.addEventListener('input', (e) => {
      this.#collateralAmount = e.target.value;
      this.#error = '';
      this.#render();
    });

    // Borrow amount input
    root.querySelector('#borrow-amount')?.addEventListener('input', (e) => {
      this.#borrowAmount = e.target.value;
      this.#error = '';
      this.#render();
    });

    // Submit
    root.querySelector('.ndi-borrow__submit')?.addEventListener('click', async () => {
      const { healthFactor } = this.#computeMetrics();
      const { valid, error } = validateBorrowForm({
        collateralSymbol: this.#collateralSymbol,
        collateralAmount: this.#collateralAmount,
        borrowAmount: this.#borrowAmount,
        healthFactor,
      });

      if (!valid) {
        this.#error = error;
        this.#render();
        return;
      }

      const params = {
        collateralSymbol: this.#collateralSymbol,
        collateralAmount: this.#collateralAmount,
        borrowAmount: this.#borrowAmount,
      };

      if (typeof this.onSubmit !== 'function') {
        this.dispatchEvent(
          new CustomEvent('ndi-borrow:submit', { bubbles: true, composed: true, detail: params }),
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
        this.#collateralAmount = '';
        this.#borrowAmount = '';
      } catch (err) {
        this.#error = translateBorrowError(
          err?.shortMessage ?? err?.message ?? String(err),
        );
      } finally {
        this.#pending = false;
        this.#render();
      }
    });
  }
}

if (!customElements.get('ndi-borrow')) {
  customElements.define('ndi-borrow', NdiBorrow);
}

export default NdiBorrow;
