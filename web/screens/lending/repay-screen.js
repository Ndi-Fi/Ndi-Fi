// web/screens/lending/repay-screen.js
import { html, css, LitElement } from 'lit';
import { OptimisticStore } from '../../store/optimistic-store.js';
import { formatAmount, parseAmount } from '../../utils/format.js';
import { lendingApi } from '../../api/lending-api.js';

const INTEREST_RATE_PER_SECOND = 0.0000000025; // ~7.9% APR

export class RepayScreen extends LitElement {
  static properties = {
    loanId: { type: String },
    loan: { type: Object },
    collateral: { type: Object },
    amount: { type: String },
    mode: { type: String },
    loading: { type: Boolean },
    error: { type: String },
    toast: { type: Object },
    _now: { state: true },
  };

  static styles = css`
    :host {
      display: block;
      padding: 16px;
      font-family: system-ui, sans-serif;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
    }
    .summary {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px 16px;
      margin-bottom: 16px;
      padding: 12px;
      border: 1px solid #e0e0e0;
      border-radius: 8px;
    }
    .summary .label {
      color: #666;
      font-size: 0.85em;
    }
    .summary .value {
      font-weight: 600;
      text-align: right;
    }
    .mode-toggle {
      display: flex;
      gap: 8px;
      margin-bottom: 16px;
    }
    .mode-toggle button {
      flex: 1;
      padding: 8px;
      border: 1px solid #ccc;
      border-radius: 6px;
      background: #fff;
      cursor: pointer;
    }
    .mode-toggle button.active {
      background: #1a73e8;
      color: #fff;
      border-color: #1a73e8;
    }
    .amount-row {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-bottom: 16px;
    }
    ndi-input {
      flex: 1;
    }
    .preview {
      padding: 12px;
      border: 1px dashed #ccc;
      border-radius: 8px;
      margin-bottom: 16px;
    }
    .preview .row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 4px;
    }
    .preview .row:last-child {
      margin-bottom: 0;
      font-weight: 600;
    }
    ndi-button {
      width: 100%;
    }
    ndi-error {
      display: block;
      margin-top: 12px;
    }
  `;

  constructor() {
    super();
    this.loanId = '';
    this.loan = null;
    this.collateral = null;
    this.amount = '';
    this.mode = 'partial';
    this.loading = false;
    this.error = '';
    this.toast = null;
    this._now = Date.now();
    this._store = new OptimisticStore();
    this._timer = null;
  }

  connectedCallback() {
    super.connectedCallback();
    this._loadState();
    this._timer = setInterval(() => {
      this._now = Date.now();
    }, 1000);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async _loadState() {
    try {
      const [loan, collateral] = await Promise.all([
        lendingApi.getLoan(this.loanId),
        lendingApi.getCollateral(this.loanId),
      ]);
      this.loan = loan;
      this.collateral = collateral;
      this._store.set('loan', loan);
      this._store.set('collateral', collateral);
    } catch (err) {
      this.error = err?.message || 'Failed to load loan state';
    }
  }

  get _principal() {
    return Number(this.loan?.principal ?? 0);
  }

  get _accruedInterest() {
    if (!this.loan) return 0;
    const lastAccrual = Number(this.loan.lastAccrualTimestamp ?? 0) * 1000;
    const elapsedSeconds = Math.max(0, (this._now - lastAccrual) / 1000);
    const baseInterest = Number(this.loan.accruedInterest ?? 0);
    return baseInterest + this._principal * INTEREST_RATE_PER_SECOND * elapsedSeconds;
  }

  get _totalDebt() {
    return this._principal + this._accruedInterest;
  }

  get _enteredAmount() {
    const parsed = parseAmount(this.amount);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  get _effectiveRepayAmount() {
    if (this.mode === 'full') {
      return this._totalDebt;
    }
    return Math.min(this._enteredAmount, this._totalDebt);
  }

  get _remainingDebt() {
    return Math.max(0, this._totalDebt - this._effectiveRepayAmount);
  }

  get _isFullRepay() {
    return this.mode === 'full' || this._enteredAmount >= this._totalDebt;
  }

  _onAmountInput(e) {
    this.amount = e.detail?.value ?? e.target?.value ?? '';
    if (this.mode === 'full') {
      this.mode = 'partial';
    }
  }

  _setMode(mode) {
    this.mode = mode;
    if (mode === 'full') {
      this.amount = formatAmount(this._totalDebt);
    }
  }

  _setMax() {
    this.mode = 'full';
    this.amount = formatAmount(this._totalDebt);
  }

  async _submit() {
    if (this.loading) return;
    this.error = '';
    const repayAmount = this._effectiveRepayAmount;
    if (repayAmount <= 0) {
      this.error = 'Enter a repayment amount greater than zero.';
      return;
    }
    if (repayAmount > this._totalDebt + 1e-9) {
      this.error = 'Repayment amount exceeds total debt.';
      return;
    }

    this.loading = true;
    const previousLoan = this.loan;
    const previousCollateral = this.collateral;

    // Optimistic update
    const optimisticLoan = {
      ...this.loan,
      principal: Math.max(0, this._principal - repayAmount),
      accruedInterest: 0,
      lastAccrualTimestamp: Math.floor(Date.now() / 1000),
    };
    this.loan = optimisticLoan;
    this._store.set('loan', optimisticLoan);

    try {
      const result = await lendingApi.repay({
        loanId: this.loanId,
        amount: repayAmount,
        full: this._isFullRepay,
      });

      // Refresh loan and collateral state after transaction
      const [loan, collateral] = await Promise.all([
        lendingApi.getLoan(this.loanId),
        lendingApi.getCollateral(this.loanId),
      ]);
      this.loan = loan;
      this.collateral = collateral;
      this._store.set('loan', loan);
      this._store.set('collateral', collateral);

      this.amount = '';
      this.mode = 'partial';
      this.toast = {
        type: 'success',
        message: this._isFullRepay
          ? 'Loan fully repaid.'
          : `Repaid ${formatAmount(repayAmount)}.`,
      };
      this.dispatchEvent(
        new CustomEvent('repay-success', {
          detail: { loanId: this.loanId, amount: repayAmount, result },
          bubbles: true,
          composed: true,
        })
      );
    } catch (err) {
      // Roll back optimistic state
      this.loan = previousLoan;
      this.collateral = previousCollateral;
      this._store.set('loan', previousLoan);
      this._store.set('collateral', previousCollateral);
      this.error = err?.message || 'Repayment failed. Please try again.';
      this.toast = {
        type: 'error',
        message: this.error,
      };
    } finally {
      this.loading = false;
    }
  }

  _dismissToast() {
    this.toast = null;
  }

  render() {
    const totalDebt = this._totalDebt;
    const remaining = this._remainingDebt;
    const interest = this._accruedInterest;

    return html`
      <div class="header">
        <h2>Repay Loan</h2>
        <span>Loan #${this.loanId}</span>
      </div>

      <div class="summary">
        <div class="label">Principal</div>
        <div class="value">${formatAmount(this._principal)}</div>
        <div class="label">Accrued Interest</div>
        <div class="value">${formatAmount(interest)}</div>
        <div class="label">Total Debt</div>
        <div class="value">${formatAmount(totalDebt)}</div>
      </div>

      <div class="mode-toggle">
        <button
          class=${this.mode === 'partial' ? 'active' : ''}
          @click=${() => this._setMode('partial')}
        >
          Partial Repay
        </button>
        <button
          class=${this.mode === 'full' ? 'active' : ''}
          @click=${() => this._setMode('full')}
        >
          Full Repay
        </button>
      </div>

      <div class="amount-row">
        <ndi-input
          type="number"
          label="Repayment Amount"
          placeholder="0.00"
          .value=${this.amount}
          ?disabled=${this.mode === 'full' || this.loading}
          @input=${this._onAmountInput}
        ></ndi-input>
        <ndi-button
          variant="secondary"
          ?disabled=${this.loading}
          @click=${this._setMax}
        >
          MAX
        </ndi-button>
      </div>

      <div class="preview">
        <div class="row">
          <span>Repaying</span>
          <span>${formatAmount(this._effectiveRepayAmount)}</span>
        </div>
        <div class="row">
          <span>Updated Interest</span>
          <span>${formatAmount(this._isFullRepay ? 0 : interest)}</span>
        </div>
        <div class="row">
          <span>Remaining Debt</span>
          <span>${formatAmount(remaining)}</span>
        </div>
      </div>

      <ndi-button
        variant="primary"
        ?loading=${this.loading}
        ?disabled=${this.loading || this._effectiveRepayAmount <= 0}
        @click=${this._submit}
      >
        ${this.loading
          ? 'Repaying...'
          : this._isFullRepay
            ? 'Repay Full Debt'
            : 'Repay'}
      </ndi-button>

      ${this.error
        ? html`<ndi-error message=${this.error}></ndi-error>`
        : ''}

      ${this.toast
        ? html`
            <ndi-toast
              type=${this.toast.type}
              message=${this.toast.message}
              @dismiss=${this._dismissToast}
            ></ndi-toast>
          `
        : ''}
    `;
  }
}

customElements.define('repay-screen', RepayScreen);