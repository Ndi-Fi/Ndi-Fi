import { html, css, LitElement } from 'lit';
import { formatUnits } from 'viem';
import { useLiquidate } from '../../hooks/useLiquidate.js';
import { useLoans } from '../../hooks/useLoans.js';
import '../../components/ndi-card.js';
import '../../components/ndi-empty-state.js';
import '../../components/ndi-toast.js';
import '../../components/ndi-error.js';

const HEALTH_FACTOR_THRESHOLD = 1;

export class LiquidateScreen extends LitElement {
  static properties = {
    loans: { type: Array },
    loading: { type: Boolean },
    error: { type: String },
    liquidatingId: { type: String },
    toastMessage: { type: String },
    toastType: { type: String },
  };

  static styles = css`
    :host {
      display: block;
      padding: 1rem;
    }

    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 1rem;
    }

    .title {
      font-size: 1.25rem;
      font-weight: 600;
      margin: 0;
    }

    .list {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }

    .row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr)) auto;
      gap: 0.75rem;
      align-items: center;
    }

    .label {
      font-size: 0.75rem;
      color: var(--ndi-color-muted, #6b7280);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }

    .value {
      font-size: 0.95rem;
      font-weight: 500;
      word-break: break-all;
    }

    .health {
      color: var(--ndi-color-danger, #dc2626);
    }

    .actions {
      display: flex;
      justify-content: flex-end;
    }

    button {
      padding: 0.5rem 1rem;
      border-radius: 0.375rem;
      border: none;
      background: var(--ndi-color-primary, #2563eb);
      color: #fff;
      font-weight: 600;
      cursor: pointer;
    }

    button:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    .refresh {
      background: transparent;
      color: var(--ndi-color-primary, #2563eb);
      border: 1px solid var(--ndi-color-primary, #2563eb);
    }
  `;

  constructor() {
    super();
    this.loans = [];
    this.loading = false;
    this.error = '';
    this.liquidatingId = null;
    this.toastMessage = '';
    this.toastType = 'info';
    this._loansHook = null;
    this._liquidateHook = null;
  }

  connectedCallback() {
    super.connectedCallback();
    this._loansHook = useLoans();
    this._liquidateHook = useLiquidate();
    this.refresh();
  }

  async refresh() {
    this.loading = true;
    this.error = '';
    try {
      const loans = await this._loansHook.fetchLoans();
      this.loans = (loans || []).filter((loan) => this._isLiquidatable(loan));
    } catch (err) {
      this.error = err?.message || 'Failed to load loans';
    } finally {
      this.loading = false;
    }
  }

  _isLiquidatable(loan) {
    const hf = Number(loan?.healthFactor ?? 0);
    return hf > 0 && hf < HEALTH_FACTOR_THRESHOLD;
  }

  _formatAmount(amount, decimals = 18) {
    if (amount === undefined || amount === null) return '—';
    try {
      return formatUnits(BigInt(amount), decimals);
    } catch {
      return String(amount);
    }
  }

  _showToast(message, type = 'info') {
    this.toastMessage = message;
    this.toastType = type;
  }

  async _handleLiquidate(loan) {
    const id = loan.id ?? loan.loanId;
    if (this.liquidatingId) return;

    this.liquidatingId = String(id);
    this.error = '';
    try {
      await this._liquidateHook.liquidate({
        loanId: id,
        borrower: loan.borrower,
        debt: loan.debt,
        collateral: loan.collateral,
      });
      this._showToast('Liquidation successful', 'success');
      await this.refresh();
    } catch (err) {
      this.error = err?.message || 'Liquidation failed';
      this._showToast('Liquidation failed', 'error');
    } finally {
      this.liquidatingId = null;
    }
  }

  render() {
    return html`
      <div class="header">
        <h2 class="title">Liquidate Loans</h2>
        <button class="refresh" @click=${this.refresh} ?disabled=${this.loading}>
          ${this.loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      ${this.error
        ? html`<ndi-error message=${this.error}></ndi-error>`
        : ''}

      ${this.loading
        ? html`<p>Loading liquidatable loans…</p>`
        : this.loans.length === 0
          ? html`
              <ndi-empty-state
                title="No liquidatable loans"
                description="All active loans are currently sufficiently collateralized."
              ></ndi-empty-state>
            `
          : html`
              <div class="list">
                ${this.loans.map((loan) => {
                  const id = loan.id ?? loan.loanId;
                  const isBusy = this.liquidatingId === String(id);
                  return html`
                    <ndi-card>
                      <div class="row">
                        <div>
                          <div class="label">Borrower</div>
                          <div class="value">${loan.borrower}</div>
                        </div>
                        <div>
                          <div class="label">Debt</div>
                          <div class="value">${this._formatAmount(loan.debt)}</div>
                        </div>
                        <div>
                          <div class="label">Collateral</div>
                          <div class="value">${this._formatAmount(loan.collateral)}</div>
                        </div>
                        <div>
                          <div class="label">Health Factor</div>
                          <div class="value health">
                            ${Number(loan.healthFactor ?? 0).toFixed(2)}
                          </div>
                        </div>
                        <div class="actions">
                          <button
                            @click=${() => this._handleLiquidate(loan)}
                            ?disabled=${Boolean(this.liquidatingId)}
                          >
                            ${isBusy ? 'Liquidating…' : 'Repay & Seize'}
                          </button>
                        </div>
                      </div>
                    </ndi-card>
                  `;
                })}
              </div>
            `}

      ${this.toastMessage
        ? html`
            <ndi-toast
              message=${this.toastMessage}
              type=${this.toastType}
              @ndi-toast-dismiss=${() => (this.toastMessage = '')}
            ></ndi-toast>
          `
        : ''}
    `;
  }
}

customElements.define('liquidate-screen', LiquidateScreen);