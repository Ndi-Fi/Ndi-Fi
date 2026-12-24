import { createInputConfig, isErrorState, formatDecimalInput } from './input-config.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

let instanceCount = 0;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

/**
 * The <ndi-input> element is an accessible, single-line text / number input
 * field with label, helper text, error messaging, an optional suffix label
 * (e.g. a token symbol), and an optional MAX button for DeFi amount inputs.
 *
 * @fires ndi:input   - Whenever the user types (detail: { value: string })
 * @fires ndi:change  - Whenever the input value is committed (detail: { value: string })
 * @fires ndi:max     - Whenever the MAX button is activated
 *
 * @example
 * <ndi-input
 *   label="Amount"
 *   type="number"
 *   placeholder="0.00"
 *   suffix="ETH"
 *   max-decimals="6"
 *   show-max
 *   helper="Enter the amount to deposit"
 * ></ndi-input>
 */
export class NdiInput extends HTMLElement {
  static get observedAttributes() {
    return [
      'type',
      'label',
      'helper',
      'error',
      'suffix',
      'placeholder',
      'value',
      'disabled',
      'readonly',
      'name',
      'max-decimals',
      'show-max',
      'max',
      'min',
      'required',
    ];
  }

  /** @type {string} */
  #instanceId = `ndi-input-${++instanceCount}`;

  /** @type {boolean} */
  #valid = true;

  /** @type {string} */
  #validationMessage = '';

  constructor() {
    super();

    const root = this.attachShadow({ mode: 'open' });

    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('./ndi-input.css', import.meta.url).href;

    const content = document.createElement('div');
    content.setAttribute('data-input-root', '');

    root.append(stylesheet, content);
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  connectedCallback() {
    this.#render();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (this.isConnected) this.#render();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * Get or set the current input value.
   * @type {string}
   */
  get value() {
    return this.#inputEl?.value ?? this.getAttribute('value') ?? '';
  }

  set value(val) {
    const control = this.#inputEl;
    if (control) {
      control.value = String(val ?? '');
      this.#validateAndRender(control.value);
    } else {
      // Shadow root not yet built — persist to attribute so #render picks it up.
      this.setAttribute('value', String(val ?? ''));
    }
  }

  /**
   * Whether the current input value passes validation.
   * @type {boolean}
   */
  get valid() {
    return this.#valid;
  }

  /**
   * Current validation message (empty string when valid).
   * @type {string}
   */
  get validationMessage() {
    return this.#validationMessage;
  }

  /**
   * Programmatically run validation and return the result.
   * @returns {boolean}
   */
  checkValidity() {
    this.#validateAndRender(this.value);
    return this.#valid;
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  get #inputEl() {
    return this.shadowRoot?.querySelector('.ndi-input__control') ?? null;
  }

  #buildConfig() {
    return createInputConfig({
      type: this.getAttribute('type'),
      label: this.getAttribute('label'),
      helper: this.getAttribute('helper'),
      error: this.getAttribute('error'),
      suffix: this.getAttribute('suffix'),
      placeholder: this.getAttribute('placeholder'),
      maxDecimals: this.getAttribute('max-decimals'),
      showMax: this.hasAttribute('show-max'),
    });
  }

  /**
   * Validate a numeric amount value against the configured constraints.
   * Returns an error message, or an empty string when valid.
   * @param {string} rawValue
   * @param {object} config
   * @returns {string}
   */
  #validateAmount(rawValue, config) {
    const value = String(rawValue ?? '').trim();
    const isRequired = this.hasAttribute('required');

    if (value === '') {
      return isRequired ? 'Amount is required' : '';
    }

    // Reject anything that is not a plain non-negative decimal number.
    if (!/^\d*(\.\d*)?$/.test(value) || value === '.') {
      return 'Enter a valid number';
    }

    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      return 'Enter a valid number';
    }

    if (numeric < 0) {
      return 'Amount cannot be negative';
    }

    // Enforce token decimals on the client.
    const maxDecimals = config.maxDecimals;
    if (Number.isInteger(maxDecimals) && maxDecimals >= 0) {
      const fraction = value.includes('.') ? value.split('.')[1] : '';
      if (fraction.length > maxDecimals) {
        return maxDecimals === 0
          ? 'Decimals are not allowed'
          : `Maximum ${maxDecimals} decimal place${maxDecimals === 1 ? '' : 's'} allowed`;
      }
    }

    const minAttr = this.getAttribute('min');
    if (minAttr !== null && minAttr !== '') {
      const min = Number(minAttr);
      if (Number.isFinite(min) && numeric < min) {
        return `Amount must be at least ${minAttr}`;
      }
    }

    const maxAttr = this.getAttribute('max');
    if (maxAttr !== null && maxAttr !== '') {
      const max = Number(maxAttr);
      if (Number.isFinite(max) && numeric > max) {
        return `Amount exceeds available balance (${maxAttr})`;
      }
    }

    return '';
  }

  /**
   * Validate the current value, update validity state, and reflect the
   * inline error message without a full re-render.
   * @param {string} value
   */
  #validateAndRender(value) {
    const config = this.#buildConfig();
    const isNumeric = config.type === 'number';

    const message = isNumeric ? this.#validateAmount(value, config) : '';
    const wasValid = this.#valid;
    const previousMessage = this.#validationMessage;

    this.#valid = message === '';
    this.#validationMessage = message;

    if (wasValid === this.#valid && previousMessage === message) return;

    const root = this.shadowRoot?.querySelector('[data-input-root]');
    if (!root) return;

    const control = this.#inputEl;
    const wrapper = root.querySelector('.ndi-input__wrapper');
    const errorEl = root.querySelector('.ndi-input__error');
    const errorId = `${this.#instanceId}-error`;
    const helperId = `${this.#instanceId}-helper`;

    const hasError = message !== '' || (this.getAttribute('error') ?? '') !== '';

    if (control) {
      if (hasError) {
        control.setAttribute('aria-invalid', 'true');
      } else {
        control.removeAttribute('aria-invalid');
      }

      const describedBy = hasError ? errorId : config.helper ? helperId : '';
      if (describedBy) {
        control.setAttribute('aria-describedby', describedBy);
      } else {
        control.removeAttribute('aria-describedby');
      }
    }

    if (wrapper) {
      wrapper.classList.toggle('ndi-input__wrapper--error', hasError);
    }

    if (errorEl) {
      errorEl.textContent = message || config.error || '';
    }

    this.dispatchEvent(
      new CustomEvent('ndi:validity', {
        bubbles: true,
        composed: true,
        detail: { valid: this.#valid, message: this.#validationMessage },
      }),
    );
  }

  #render() {
    const root = this.shadowRoot?.querySelector('[data-input-root]');
    if (!root) return;

    const config = this.#buildConfig();
    const id = this.#instanceId;
    const controlId = `${id}-control`;
    const errorId = `${id}-error`;
    const helperId = `${id}-helper`;

    const isDisabled = this.hasAttribute('disabled');
    const isReadonly = this.hasAttribute('readonly');
    const name = this.getAttribute('name') ?? '';

    // Preserve current value across re-renders caused by attribute changes.
    const currentValue = this.#inputEl?.value ?? this.getAttribute('value') ?? '';

    // Validate the current value so inline errors and validity state stay in sync.
    const isNumericConfig = config.type === 'number';
    const validationMessage = isNumericConfig
      ? this.#validateAmount(currentValue, config)
      : '';
    this.#valid = validationMessage === '';
    this.#validationMessage = validationMessage;

    const hasError = isErrorState(config) || validationMessage !== '';
    const displayError = validationMessage || config.error;

    // aria-describedby: reference both error and helper text when present so
    // screen readers announce all supporting information.
    const describedByIds = [];
    if (hasError) describedByIds.push(errorId);
    if (config.helper) describedByIds.push(helperId);
    const describedBy = describedByIds.join(' ');

    // For number inputs we keep the native type as "text" and validate
    // manually so we can control decimal formatting precisely.
    // inputmode="decimal" shows a decimal keyboard on mobile.
    const isNumeric = config.type === 'number';
    const nativeType = isNumeric ? 'text' : config.type;
    const inputMode = isNumeric ? 'decimal' : '';

    // Build class list for the wrapper div.
    const wrapperClasses = [
      'ndi-input__wrapper',
      hasError ? 'ndi-input__wrapper--error' : '',
      isDisabled ? 'ndi-input__wrapper--disabled' : '',
    ]
      .filter(Boolean)
      .join(' ');

    root.innerHTML = `
      <div class="ndi-input__field">
        <label
          class="ndi-input__label"
          for="${escapeHtml(controlId)}"
        >${escapeHtml(config.label)}</label>

        <div class="${escapeHtml(wrapperClasses)}">
          <input
            class="ndi-input__control"
            id="${escapeHtml(controlId)}"
            type="${escapeHtml(nativeType)}"
            ${inputMode ? `inputmode="${escapeHtml(inputMode)}"` : ''}
            ${config.placeholder ? `placeholder="${escapeHtml(config.placeholder)}"` : ''}
            ${name ? `name="${escapeHtml(name)}"` : ''}
            ${describedBy ? `aria-describedby="${escapeHtml(describedBy)}"` : ''}
            ${hasError ? 'aria-invalid="true"' : 'aria-invalid="false"'}
            ${isDisabled ? 'disabled' : ''}
            ${isReadonly ? 'readonly' : ''}
            value="${escapeHtml(currentValue)}"
            autocomplete="off"
            spellcheck="false"
          />

          ${config.suffix ? `<span class="ndi-input__suffix" aria-hidden="true">${escapeHtml(config.suffix)}</span>` : ''}

          ${
            config.showMax
              ? `<button
                  class="ndi-input__max-btn"
                  type="button"
                  aria-label="Set maximum value"
                  ${isDisabled ? 'disabled' : ''}
                >MAX</button>`
              : ''
          }
        </div>

        ${
          config.helper
            ? `<p class="ndi-input__helper" id="${escapeHtml(helperId)}">${escapeHtml(config.helper)}</p>`
            : ''
        }

        <p
          class="ndi-input__error"
          id="${escapeHtml(errorId)}"
          role="alert"
          aria-live="polite"
          ${hasError ? '' : 'hidden'}
        >${escapeHtml(displayError)}</p>
      </div>`;

    this.#bindEvents(config, isNumeric);
  }

  #bindEvents(config, isNumeric) {
    const control = this.#inputEl;
    if (!control) return;

    control.addEventListener('input', () => {
      let val = control.value;

      if (isNumeric) {
        val = formatDecimalInput(val, config.maxDecimals);
        // Only rewrite the value when sanitised form differs, to avoid
        // moving the cursor unnecessarily on valid input.
        if (val !== control.value) {
          const pos = control.selectionStart ?? val.length;
          control.value = val;
          // Restore cursor position after programmatic change.
          try {
            control.setSelectionRange(pos, pos);
          } catch {
            // Some input types don't support setSelectionRange; ignore.
          }
        }
      }

      if (isNumeric) {
        this.#validateAndRender(val);
      }

      this.dispatchEvent(
        new CustomEvent('ndi:input', {
          bubbles: true,
          composed: true,
          detail: { value: val, valid: this.#valid, message: this.#validationMessage },
        }),
      );
    });

    control.addEventListener('change', () => {
      if (isNumeric) {
        this.#validateAndRender(control.value);
      }

      this.dispatchEvent(
        new CustomEvent('ndi:change', {
          bubbles: true,
          composed: true,
          detail: {
            value: control.value,
            valid: this.#valid,
            message: this.#validationMessage,
          },
        }),
      );
    });

    const maxBtn = this.shadowRoot?.querySelector('.ndi-input__max-btn');
    if (maxBtn) {
      maxBtn.addEventListener('click', () => {
        this.dispatchEvent(
          new CustomEvent('ndi:max', {
            bubbles: true,
            composed: true,
          }),
        );
      });
      // Native <button> is already keyboard reachable (Enter/Space), but we
      // ensure focus stays visible and the control remains in tab order.
      maxBtn.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          maxBtn.click();
        }
      });
    }
  }
}

if (!customElements.get('ndi-input')) {
  customElements.define('ndi-input', NdiInput);
}

export { NdiInput };
export default NdiInput;
