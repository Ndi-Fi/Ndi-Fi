/**
 * <ndi-borrow-form> — borrow against deposited collateral, with a live
 * preview of the resulting health factor. Amounts that would push the health
 * factor below `min-health-factor` are refused before anything is signed.
 *
 * ```html
 * <ndi-borrow-form token="USDC" price="1"
 *   collateral-value="1000" debt-value="200" liquidation-threshold="0.8">
 * </ndi-borrow-form>
 * <script type="module">
 *   document.querySelector('ndi-borrow-form').onSubmit = (amount) => lending.borrow(amount);
 * </script>
 * ```
 *
 * Attributes
 *   token, decimals, disabled
 *   collateral-value       collateral value in USD
 *   debt-value             current debt value in USD (default 0)
 *   liquidation-threshold  0–1 (default 0.8)
 *   price                  USD price of one borrowed token (default 1)
 *   min-health-factor      lowest health factor a borrow may leave (default 1.1)
 *   liquidity              optional cap: tokens available in the pool
 *
 * Event: ndi-borrow  detail: { amount, token }
 */

import { NdiAmountForm } from './amount-form.js';
import { formatAmount, healthFactor, maxBorrowable } from './amount.js';

export class NdiBorrowForm extends NdiAmountForm {
  static copy = {
    label: 'Borrow amount',
    submit: 'Borrow',
    pending: 'Borrowing…',
    success: (amount, token) => `Borrowed ${amount} ${token}.`,
    event: 'ndi-borrow',
    maxLabel: 'borrow limit',
  };

  static get observedAttributes() {
    return [
      ...super.observedAttributes,
      'collateral-value', 'debt-value', 'liquidation-threshold', 'price', 'min-health-factor', 'liquidity',
    ];
  }

  get position() {
    return {
      collateralValue: this.numberAttr('collateral-value', 0),
      debtValue: this.numberAttr('debt-value', 0),
      liquidationThreshold: this.numberAttr('liquidation-threshold', 0.8),
      price: this.numberAttr('price', 1),
      minHealthFactor: this.numberAttr('min-health-factor', 1.1),
    };
  }

  /** Health factor after borrowing `amount` tokens. */
  healthFactorAfter(amount) {
    const p = this.position;
    return healthFactor({ ...p, debtValue: p.debtValue + amount * p.price });
  }

  maxAmount() {
    const limit = maxBorrowable({ ...this.position, decimals: this.decimals });
    const liquidity = this.numberAttr('liquidity', Infinity);
    return Math.min(limit, liquidity);
  }

  extraValidation(amount) {
    const hf = this.healthFactorAfter(amount);
    const { minHealthFactor } = this.position;
    if (hf < minHealthFactor) {
      return `This would bring your health factor to ${hf.toFixed(2)}, below the minimum of ${minHealthFactor.toFixed(2)}.`;
    }
    return '';
  }

  renderPreview(amount) {
    const hf = this.healthFactorAfter(amount);
    const { minHealthFactor } = this.position;
    this.toggleAttribute('data-risky', hf < minHealthFactor);
    const value = Number.isFinite(hf) ? hf.toFixed(2) : formatAmount(hf);
    return `Health factor after borrowing: ${value}`;
  }
}

if (!customElements.get('ndi-borrow-form')) {
  customElements.define('ndi-borrow-form', NdiBorrowForm);
}
