/**
 * <ndi-deposit-form> — deposit an amount into a vault / lending pool.
 *
 * ```html
 * <ndi-deposit-form token="XLM" balance="250.5"></ndi-deposit-form>
 * <script type="module">
 *   const form = document.querySelector('ndi-deposit-form');
 *   form.onSubmit = (amount) => vault.deposit(amount);   // returns a promise
 *   form.addEventListener('ndi-deposit', (e) => console.log(e.detail.amount));
 * </script>
 * ```
 *
 * Attributes: token, decimals, balance (wallet balance; caps the amount), disabled
 * Event: ndi-deposit  detail: { amount, token }
 */

import { NdiAmountForm } from './amount-form.js';

export class NdiDepositForm extends NdiAmountForm {
  static copy = {
    label: 'Deposit amount',
    submit: 'Deposit',
    pending: 'Depositing…',
    success: (amount, token) => `Deposited ${amount} ${token}.`,
    event: 'ndi-deposit',
    maxLabel: 'balance',
  };

  static get observedAttributes() {
    return [...super.observedAttributes, 'balance'];
  }

  maxAmount() {
    return this.numberAttr('balance', Infinity);
  }
}

if (!customElements.get('ndi-deposit-form')) {
  customElements.define('ndi-deposit-form', NdiDepositForm);
}
