// web/portfolio/portfolio-view.js
import { LitElement, html, css } from 'lit';
import { portfolioStore } from './portfolio-store.js';
import '../components/ndi-card.js';
import '../components/ndi-data-table.js';
import '../components/ndi-empty-state.js';

const DEFAULT_POLL_INTERVAL = 15000;

/**
 * Portfolio dashboard aggregating the user's deposits, loans, stakes, and
 * rewards across both chains.
 *
 * @element ndi-portfolio-view
 */
export class NdiPortfolioView extends LitElement {
  static get properties() {
    return {
      /** Poll interval in milliseconds. */
      pollInterval: { type: Number, attribute: 'poll-interval' },
      /** Whether the view is connected to the store and polling. */
      connected: { type: Boolean, state: true },
      /** Aggregated portfolio state from the store. */
      portfolio: { type: Object, state: true },
      /** Loading flag. */
      loading: { type: Boolean, state: true },
      /** Error message, if any. */
      error: { type: String, state: true },
    };
  }

  static get styles() {
    return css`
      :host {
        display: block;
        font-family: inherit;
      }

      .portfolio {
        display: flex;
        flex-direction: column;
        gap: 1.5rem;
      }

      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
      }

      .header h2 {
        margin: 0;
        font-size: 1.5rem;
      }

      .summary {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: 1rem;
      }

      .error {
        color: var(--ndi-color-error, #b00020);
        font-size: 0.875rem;
      }

      .refresh-button {
        cursor: pointer;
        padding: 0.5rem 1rem;
        border-radius: 0.375rem;
        border: 1px solid var(--ndi-color-border, #ccc);
        background: var(--ndi-color-surface, #fff);
        color: inherit;
        font: inherit;
      }

      .refresh-button:disabled {
        opacity: 0.6;
        cursor: default;
      }
    `;
  }

  constructor() {
    super();
    this.pollInterval = DEFAULT_POLL_INTERVAL;
    this.connected = false;
    this.portfolio = null;
    this.loading = false;
    this.error = null;

    this._pollTimer = null;
    this._onStoreChange = this._onStoreChange.bind(this);
  }

  connectedCallback() {
    super.connectedCallback();
    this._connect();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._disconnect();
  }

  /**
   * Subscribe to the portfolio store and start polling.
   */
  _connect() {
    if (this.connected) return;
    this.connected = true;
    portfolioStore.subscribe(this._onStoreChange);
    this._onStoreChange(portfolioStore.getState());
    this._startPolling();
  }

  /**
   * Unsubscribe from the portfolio store and stop polling.
   */
  _disconnect() {
    if (!this.connected) return;
    this.connected = false;
    portfolioStore.unsubscribe(this._onStoreChange);
    this._stopPolling();
  }

  _onStoreChange(state) {
    this.portfolio = state?.portfolio ?? null;
    this.loading = Boolean(state?.loading);
    this.error = state?.error ?? null;
  }

  _startPolling() {
    this._stopPolling();
    const interval = Number(this.pollInterval);
    if (!Number.isFinite(interval) || interval <= 0) return;
    this._pollTimer = setInterval(() => {
      this.refresh();
    }, interval);
  }

  _stopPolling() {
    if (this._pollTimer != null) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  /**
   * Refresh portfolio data from the store.
   * @returns {Promise<void>}
   */
  async refresh() {
    try {
      await portfolioStore.refresh();
    } catch (err) {
      this.error = err?.message ?? String(err);
    }
  }

  _formatUsd(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return '$0.00';
    return num.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  _formatAmount(value, symbol) {
    const num = Number(value);
    if (!Number.isFinite(num)) return `0 ${symbol ?? ''}`.trim();
    const formatted = num.toLocaleString('en-US', {
      maximumFractionDigits: 6,
    });
    return symbol ? `${formatted} ${symbol}` : formatted;
  }

  _hasPositions() {
    const p = this.portfolio;
    if (!p) return false;
    const positions = this._getPositions();
    return positions.length > 0;
  }

  _getPositions() {
    const p = this.portfolio;
    if (!p) return [];
    if (Array.isArray(p.positions)) return p.positions;

    const positions = [];
    const push = (items, type) => {
      if (!Array.isArray(items)) return;
      for (const item of items) {
        positions.push({ type, ...item });
      }
    };

    push(p.deposits, 'deposit');
    push(p.vaultShares, 'vault');
    push(p.loans, 'loan');
    push(p.stakes, 'stake');
    push(p.rewards, 'reward');
    push(p.ndiBalances, 'ndi');
    return positions;
  }

  _getColumns() {
    return [
      { key: 'type', label: 'Type' },
      { key: 'chain', label: 'Chain' },
      { key: 'label', label: 'Position' },
      {
        key: 'amount',
        label: 'Amount',
        render: (row) => this._formatAmount(row.amount, row.symbol),
      },
      {
        key: 'usdValue',
        label: 'USD Value',
        render: (row) => this._formatUsd(row.usdValue),
      },
    ];
  }

  _renderSummary() {
    const totals = this.portfolio?.totals ?? {};
    const cards = [
      { label: 'Total Value', value: totals.totalUsd ?? 0 },
      { label: 'Deposits', value: totals.depositsUsd ?? 0 },
      { label: 'Loans', value: totals.loansUsd ?? 0 },
      { label: 'Stakes', value: totals.stakesUsd ?? 0 },
      { label: 'Rewards', value: totals.rewardsUsd ?? 0 },
      { label: 'NDI Balance', value: totals.ndiUsd ?? 0 },
    ];

    return html`
      <div class="summary">
        ${cards.map(
          (card) => html`
            <ndi-card heading=${card.label}>
              <span class="summary-value">${this._formatUsd(card.value)}</span>
            </ndi-card>
          `
        )}
      </div>
    `;
  }

  _renderPositions() {
    if (!this._hasPositions()) {
      return html`
        <ndi-empty-state
          heading="No positions yet"
          message="Your deposits, loans, stakes, and rewards will appear here once you have activity on either chain."
        ></ndi-empty-state>
      `;
    }

    return html`
      <ndi-data-table
        .columns=${this._getColumns()}
        .rows=${this._getPositions()}
      ></ndi-data-table>
    `;
  }

  render() {
    return html`
      <div class="portfolio">
        <div class="header">
          <h2>Portfolio</h2>
          <button
            class="refresh-button"
            ?disabled=${this.loading}
            @click=${() => this.refresh()}
          >
            ${this.loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        ${this.error
          ? html`<div class="error" role="alert">${this.error}</div>`
          : ''}

        ${this._renderSummary()}
        ${this._renderPositions()}
      </div>
    `;
  }
}

customElements.define('ndi-portfolio-view', NdiPortfolioView);

export default NdiPortfolioView;