/**
 * Shared base for Ndi-Fi amount forms (deposit, borrow, …). Light DOM with a
 * native <form>, <label> and <input>, so it is accessible without extra ARIA
 * plumbing and Testing Library can query it by role and label.
 *
 * Subclasses provide copy through `static copy` and may override
 * `maxAmount()`, `extraValidation(amount)` and `renderPreview(amount)`.
 *
 * Common attributes: token (default "XLM"), decimals (default 7)
 * Property: onSubmit — async (amount: string) => unknown; performs the
 *           transaction. A rejection is shown to the user, not thrown.
 */

import { describeError } from '../error/error-templates.js';
import { reportError } from '../../errors/error-reporter.js';
import { formatAmount, parseAmount } from './amount.js';

let formCount = 0;

export class NdiAmountForm extends HTMLElement {
  static copy = {
    label: 'Amount',
    submit: 'Submit',
    pending: 'Submitting…',
    success: (amount, token) => `Submitted ${amount} ${token}.`,
    event: 'ndi-amount-submit',
    maxLabel: 'limit',
  };

  static get observedAttributes() {
    return ['token', 'decimals', 'disabled'];
  }

  constructor() {
    super();
    this.onSubmit = null;
    this._busy = false;
    this._els = null;
  }

  get token() {
    return this.getAttribute('token') || 'XLM';
  }

  get decimals() {
    const value = Number.parseInt(this.getAttribute('decimals') ?? '', 10);
    return Number.isInteger(value) && value >= 0 && value <= 18 ? value : 7;
  }

  /** Numeric attribute helper for subclasses. */
  numberAttr(name, fallback) {
    const value = Number.parseFloat(this.getAttribute(name) ?? '');
    return Number.isFinite(value) ? value : fallback;
  }

  /** Largest valid amount. Subclasses override. */
  maxAmount() {
    return Infinity;
  }

  /** Extra checks after basic parsing; return an error string or ''. */
  extraValidation() {
    return '';
  }

  /** Text for the live preview line (e.g. resulting health factor), or ''. */
  renderPreview() {
    return '';
  }

  connectedCallback() {
    if (!this._els) this._build();
    this.update();
  }

  attributeChangedCallback() {
    if (this._els) this.update();
  }

  /** Re-renders hint, preview and disabled state from current attributes. */
  update() {
    const { input, submit, maxButton, hint, preview } = this._els;
    const max = this.maxAmount();
    const copy = this.constructor.copy;
    hint.textContent = Number.isFinite(max)
      ? `Available ${copy.maxLabel}: ${formatAmount(max, this.decimals)} ${this.token}`
      : '';
    hint.hidden = !hint.textContent;
    maxButton.hidden = !Number.isFinite(max);
    const parsed = parseAmount(input.value, { decimals: this.decimals });
    const previewText = this.renderPreview(parsed.ok ? parsed.amount : 0);
    preview.textContent = previewText;
    preview.hidden = !previewText;
    const disabled = this.hasAttribute('disabled') || this._busy;
    input.disabled = disabled;
    submit.disabled = disabled;
    maxButton.disabled = disabled;
  }

  /** Validates the current input; returns the parsed amount or null. */
  validate() {
    const { input } = this._els;
    const parsed = parseAmount(input.value, {
      decimals: this.decimals,
      max: this.maxAmount(),
      token: this.token,
      maxLabel: this.constructor.copy.maxLabel,
    });
    const error = parsed.ok ? this.extraValidation(parsed.amount) : parsed.error;
    this._setError(error);
    return error ? null : parsed;
  }

  async submit() {
    if (this._busy) return;
    const parsed = this.validate();
    if (!parsed) {
      this._els.input.focus();
      return;
    }
    const copy = this.constructor.copy;
    this._busy = true;
    this._setStatus('');
    this._els.submit.textContent = copy.pending;
    this._els.submit.setAttribute('aria-busy', 'true');
    this.update();
    try {
      await this.onSubmit?.(parsed.value);
      this._els.input.value = '';
      this._setStatus(copy.success(parsed.value, this.token));
      this.dispatchEvent(new CustomEvent(copy.event, {
        bubbles: true,
        composed: true,
        detail: { amount: parsed.value, token: this.token },
      }));
    } catch (error) {
      const description = describeError(error);
      this._setError(`${description.title}. ${description.message}`);
      reportError(error, { source: this.localName });
    } finally {
      this._busy = false;
      this._els.submit.textContent = copy.submit;
      this._els.submit.removeAttribute('aria-busy');
      this.update();
    }
  }

  _setError(message) {
    const { input, error } = this._els;
    error.textContent = message;
    error.hidden = !message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  _setStatus(message) {
    this._els.status.textContent = message;
  }

  _build() {
    const doc = this.ownerDocument;
    const id = `${this.localName}-${++formCount}`;
    const copy = this.constructor.copy;
    const make = (tag, props = {}) => Object.assign(doc.createElement(tag), props);

    const form = make('form', { className: 'ndi-amount-form', noValidate: true });
    const label = make('label', { className: 'ndi-amount-form__label', htmlFor: `${id}-input`, textContent: copy.label });
    const row = make('div', { className: 'ndi-amount-form__row' });
    const input = make('input', {
      id: `${id}-input`,
      className: 'ndi-amount-form__input',
      name: 'amount',
      type: 'text',
      inputMode: 'decimal',
      autocomplete: 'off',
      placeholder: '0.0',
    });
    input.setAttribute('aria-describedby', `${id}-hint ${id}-error ${id}-preview`);
    const suffix = make('span', { className: 'ndi-amount-form__suffix' });
    suffix.setAttribute('aria-hidden', 'true');
    const maxButton = make('button', { type: 'button', className: 'ndi-amount-form__max', textContent: 'Max' });
    maxButton.setAttribute('aria-label', `Use maximum ${copy.maxLabel}`);
    const hint = make('p', { id: `${id}-hint`, className: 'ndi-amount-form__hint' });
    const preview = make('p', { id: `${id}-preview`, className: 'ndi-amount-form__preview' });
    preview.setAttribute('aria-live', 'polite');
    const error = make('p', { id: `${id}-error`, className: 'ndi-amount-form__error', hidden: true });
    error.setAttribute('role', 'alert');
    const submit = make('button', { type: 'submit', className: 'ndi-amount-form__submit', textContent: copy.submit });
    const status = make('p', { className: 'ndi-amount-form__status' });
    status.setAttribute('role', 'status');

    row.append(input, suffix, maxButton);
    form.append(label, row, hint, preview, error, submit, status);
    this.append(form);
    this._els = { form, input, suffix, maxButton, hint, preview, error, submit, status };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submit();
    });
    input.addEventListener('input', () => {
      if (!this._els.error.hidden) this._setError('');
      this._setStatus('');
      this.update();
    });
    maxButton.addEventListener('click', () => {
      const max = this.maxAmount();
      if (Number.isFinite(max)) {
        input.value = String(max);
        this._setError('');
        this.update();
      }
    });
    const syncSuffix = () => { suffix.textContent = this.token; };
    syncSuffix();
    new MutationObserver(syncSuffix).observe(this, { attributes: true, attributeFilter: ['token'] });
  }
}
