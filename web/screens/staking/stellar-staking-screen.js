/**
 * Stellar Staking Screen
 *
 * Mirrors the Ethereum staking UI for the Soroban `ndi_staking` contract.
 * Uses Freighter for signing and the Stellar SDK for transaction submission.
 *
 * Reuses shared UI components:
 *   - ndi-input
 *   - ndi-button
 *   - ndi-toast
 *   - ndi-notice-banner
 *   - ndi-error
 */

import { StellarStakingService } from '../../services/stellar-staking-service.js';
import { FreighterWallet } from '../../services/freighter-wallet.js';
import { formatTokenAmount, parseTokenAmount } from '../../utils/token-amount.js';
import { showToast } from '../../components/ndi-toast.js';

const STELLAR_STAKING_SCREEN_TEMPLATE = `
  <section class="ndi-staking-screen ndi-staking-screen--stellar" data-variant="stellar">
    <header class="ndi-staking-screen__header">
      <h1 class="ndi-staking-screen__title">Stake NDI LP (Stellar)</h1>
      <p class="ndi-staking-screen__subtitle">
        Stake your LP tokens in the Soroban <code>ndi_staking</code> contract to earn NDI rewards.
      </p>
    </header>

    <ndi-notice-banner
      class="ndi-staking-screen__banner"
      data-role="network-banner"
      tone="info"
      hidden
    ></ndi-notice-banner>

    <ndi-error
      class="ndi-staking-screen__error"
      data-role="error"
      hidden
    ></ndi-error>

    <div class="ndi-staking-screen__stats">
      <div class="ndi-staking-screen__stat">
        <span class="ndi-staking-screen__stat-label">Fixed APR</span>
        <span class="ndi-staking-screen__stat-value" data-role="apr">—</span>
      </div>
      <div class="ndi-staking-screen__stat">
        <span class="ndi-staking-screen__stat-label">Accrued NDI Rewards</span>
        <span class="ndi-staking-screen__stat-value" data-role="accrued-rewards">—</span>
      </div>
      <div class="ndi-staking-screen__stat">
        <span class="ndi-staking-screen__stat-label">Staked LP</span>
        <span class="ndi-staking-screen__stat-value" data-role="staked-balance">—</span>
      </div>
      <div class="ndi-staking-screen__stat">
        <span class="ndi-staking-screen__stat-label">Wallet LP Balance</span>
        <span class="ndi-staking-screen__stat-value" data-role="wallet-lp-balance">—</span>
      </div>
    </div>

    <div class="ndi-staking-screen__actions">
      <div class="ndi-staking-screen__panel" data-panel="stake">
        <h2 class="ndi-staking-screen__panel-title">Stake LP</h2>
        <ndi-input
          data-role="stake-amount"
          type="number"
          min="0"
          step="any"
          placeholder="0.0"
          label="Amount to stake"
        ></ndi-input>
        <ndi-button
          data-role="stake-button"
          variant="primary"
        >Stake LP</ndi-button>
      </div>

      <div class="ndi-staking-screen__panel" data-panel="claim">
        <h2 class="ndi-staking-screen__panel-title">Claim NDI Rewards</h2>
        <p class="ndi-staking-screen__panel-hint">
          Claim your accrued NDI rewards from the staking contract.
        </p>
        <ndi-button
          data-role="claim-button"
          variant="secondary"
        >Claim NDI</ndi-button>
      </div>

      <div class="ndi-staking-screen__panel" data-panel="unstake">
        <h2 class="ndi-staking-screen__panel-title">Unstake LP</h2>
        <p class="ndi-staking-screen__panel-hint">
          Unstaking is subject to a cooldown period before LP tokens are released.
        </p>
        <ndi-input
          data-role="unstake-amount"
          type="number"
          min="0"
          step="any"
          placeholder="0.0"
          label="Amount to unstake"
        ></ndi-input>
        <ndi-button
          data-role="unstake-button"
          variant="secondary"
        >Unstake LP</ndi-button>
        <p class="ndi-staking-screen__cooldown" data-role="cooldown-info" hidden></p>
      </div>
    </div>

    <footer class="ndi-staking-screen__footer">
      <span class="ndi-staking-screen__status" data-role="tx-status" aria-live="polite"></span>
    </footer>
  </section>
`;

export class StellarStakingScreen {
  /**
   * @param {Object} [options]
   * @param {HTMLElement} [options.container] - Root element to mount into.
   * @param {StellarStakingService} [options.stakingService]
   * @param {FreighterWallet} [options.wallet]
   * @param {string} [options.network] - 'PUBLIC' | 'TESTNET'
   */
  constructor(options = {}) {
    this.container = options.container || null;
    this.stakingService = options.stakingService || new StellarStakingService();
    this.wallet = options.wallet || new FreighterWallet();
    this.network = options.network || 'TESTNET';

    this.state = {
      connected: false,
      address: null,
      apr: null,
      accruedRewards: '0',
      stakedBalance: '0',
      walletLpBalance: '0',
      cooldownSeconds: 0,
      pendingCooldown: null,
      busy: false,
    };

    this._boundHandlers = {};
    this._root = null;
  }

  /**
   * Mount the screen into the provided container (or the one passed to the constructor).
   * @param {HTMLElement} [container]
   */
  async mount(container) {
    if (container) {
      this.container = container;
    }
    if (!this.container) {
      throw new Error('StellarStakingScreen: container is required to mount.');
    }

    this.container.innerHTML = STELLAR_STAKING_SCREEN_TEMPLATE;
    this._root = this.container.querySelector('.ndi-staking-screen--stellar');

    this._cacheElements();
    this._bindEvents();
    this._render();

    await this._initialize();
  }

  /**
   * Unmount the screen and clean up listeners.
   */
  unmount() {
    this._unbindEvents();
    if (this.container) {
      this.container.innerHTML = '';
    }
    this._root = null;
    this._elements = null;
  }

  /**
   * Refresh balances, APR, and accrued rewards.
   */
  async refresh() {
    if (!this.state.connected || !this.state.address) {
      return;
    }

    try {
      const [apr, accruedRewards, stakedBalance, walletLpBalance, cooldown] = await Promise.all([
        this.stakingService.getApr(),
        this.stakingService.getAccruedRewards(this.state.address),
        this.stakingService.getStakedBalance(this.state.address),
        this.stakingService.getWalletLpBalance(this.state.address),
        this.stakingService.getCooldownInfo(this.state.address),
      ]);

      this.state.apr = apr;
      this.state.accruedRewards = accruedRewards;
      this.state.stakedBalance = stakedBalance;
      this.state.walletLpBalance = walletLpBalance;
      this.state.cooldownSeconds = cooldown?.cooldownSeconds ?? 0;
      this.state.pendingCooldown = cooldown?.pendingUnstake ?? null;

      this._render();
    } catch (err) {
      this._showError(err);
    }
  }

  // ---------------------------------------------------------------------------
  // Initialization
  // ---------------------------------------------------------------------------

  async _initialize() {
    this._showNetworkBanner();

    try {
      const connected = await this.wallet.isConnected();
      if (connected) {
        const address = await this.wallet.getPublicKey();
        this.state.connected = true;
        this.state.address = address;
        await this.refresh();
      } else {
        this._render();
      }
    } catch (err) {
      this._showError(err);
    }
  }

  _showNetworkBanner() {
    if (!this._elements?.networkBanner) return;

    const banner = this._elements.networkBanner;
    if (this.network === 'TESTNET') {
      banner.setAttribute('tone', 'warning');
      banner.textContent = 'You are connected to Stellar TESTNET. Transactions use test assets.';
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  // ---------------------------------------------------------------------------
  // DOM helpers
  // ---------------------------------------------------------------------------

  _cacheElements() {
    const q = (sel) => this._root.querySelector(sel);
    this._elements = {
      networkBanner: q('[data-role="network-banner"]'),
      error: q('[data-role="error"]'),
      apr: q('[data-role="apr"]'),
      accruedRewards: q('[data-role="accrued-rewards"]'),
      stakedBalance: q('[data-role="staked-balance"]'),
      walletLpBalance: q('[data-role="wallet-lp-balance"]'),
      stakeAmount: q('[data-role="stake-amount"]'),
      stakeButton: q('[data-role="stake-button"]'),
      claimButton: q('[data-role="claim-button"]'),
      unstakeAmount: q('[data-role="unstake-amount"]'),
      unstakeButton: q('[data-role="unstake-button"]'),
      cooldownInfo: q('[data-role="cooldown-info"]'),
      txStatus: q('[data-role="tx-status"]'),
    };
  }

  _bindEvents() {
    this._boundHandlers.onStake = () => this._handleStake();
    this._boundHandlers.onClaim = () => this._handleClaim();
    this._boundHandlers.onUnstake = () => this._handleUnstake();

    this._elements.stakeButton?.addEventListener('click', this._boundHandlers.onStake);
    this._elements.claimButton?.addEventListener('click', this._boundHandlers.onClaim);
    this._elements.unstakeButton?.addEventListener('click', this._boundHandlers.onUnstake);
  }

  _unbindEvents() {
    if (!this._elements) return;
    this._elements.stakeButton?.removeEventListener('click', this._boundHandlers.onStake);
    this._elements.claimButton?.removeEventListener('click', this._boundHandlers.onClaim);
    this._elements.unstakeButton?.removeEventListener('click', this._boundHandlers.onUnstake);
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  _render() {
    if (!this._elements) return;

    const { apr, accruedRewards, stakedBalance, walletLpBalance } = this.state;

    this._elements.apr.textContent =
      apr === null || apr === undefined ? '—' : `${Number(apr).toFixed(2)}%`;

    this._elements.accruedRewards.textContent =
      accruedRewards === null || accruedRewards === undefined
        ? '—'
        : formatTokenAmount(accruedRewards, 'NDI');

    this._elements.stakedBalance.textContent =
      stakedBalance === null || stakedBalance === undefined
        ? '—'
        : formatTokenAmount(stakedBalance, 'LP');

    this._elements.walletLpBalance.textContent =
      walletLpBalance === null || walletLpBalance === undefined
        ? '—'
        : formatTokenAmount(walletLpBalance, 'LP');

    this._renderCooldownInfo();
    this._renderBusyState();
  }

  _renderCooldownInfo() {
    const el = this._elements.cooldownInfo;
    if (!el) return;

    const { cooldownSeconds, pendingCooldown } = this.state;

    if (pendingCooldown) {
      const remaining = this._formatDuration(pendingCooldown.remainingSeconds ?? cooldownSeconds);
      el.textContent = `Cooldown active: ${formatTokenAmount(pendingCooldown.amount, 'LP')} LP will be available in ${remaining}.`;
      el.hidden = false;
    } else if (cooldownSeconds > 0) {
      el.textContent = `Unstaking cooldown period: ${this._formatDuration(cooldownSeconds)}.`;
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  _renderBusyState() {
    const busy = this.state.busy;
    const buttons = [
      this._elements.stakeButton,
      this._elements.claimButton,
      this._elements.unstakeButton,
    ];

    for (const btn of buttons) {
      if (!btn) continue;
      if (busy) {
        btn.setAttribute('disabled', 'true');
        btn.setAttribute('loading', 'true');
      } else {
        btn.removeAttribute('disabled');
        btn.removeAttribute('loading');
      }
    }
  }

  _setStatus(message) {
    if (this._elements?.txStatus) {
      this._elements.txStatus.textContent = message || '';
    }
  }

  _showError(err) {
    const message = err?.message || String(err);
    if (this._elements?.error) {
      this._elements.error.textContent = message;
      this._elements.error.hidden = false;
    }
    showToast(message, { type: 'error' });
  }

  _clearError() {
    if (this._elements?.error) {
      this._elements.error.textContent = '';
      this._elements.error.hidden = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async _handleStake() {
    if (this.state.busy) return;
    this._clearError();

    const rawAmount = this._elements.stakeAmount?.value;
    const amount = parseTokenAmount(rawAmount);

    if (!amount || amount <= 0) {
      this._showError(new Error('Enter a valid LP amount to stake.'));
      return;
    }

    await this._runAction('Staking LP', async () => {
      await this._ensureConnected();
      const tx = await this.stakingService.buildStakeTransaction({
        address: this.state.address,
        amount,
      });
      const result = await this._signAndSubmit(tx);
      this._setStatus(`Stake submitted: ${result.hash}`);
      showToast(`Staked ${formatTokenAmount(amount, 'LP')}`, { type: 'success' });
      this._elements.stakeAmount.value = '';
      await this.refresh();
    });
  }

  async _handleClaim() {
    if (this.state.busy) return;
    this._clearError();

    await this._runAction('Claiming NDI rewards', async () => {
      await this._ensureConnected();
      const tx = await this.stakingService.buildClaimTransaction({
        address: this.state.address,
      });
      const result = await this._signAndSubmit(tx);
      this._setStatus(`Claim submitted: ${result.hash}`);
      showToast('Claimed NDI rewards', { type: 'success' });
      await this.refresh();
    });
  }

  async _handleUnstake() {
    if (this.state.busy) return;
    this._clearError();

    const rawAmount = this._elements.unstakeAmount?.value;
    const amount = parseTokenAmount(rawAmount);

    if (!amount || amount <= 0) {
      this._showError(new Error('Enter a valid LP amount to unstake.'));
      return;
    }

    await this._runAction('Unstaking LP', async () => {
      await this._ensureConnected();
      const tx = await this.stakingService.buildUnstakeTransaction({
        address: this.state.address,
        amount,
      });
      const result = await this._signAndSubmit(tx);
      this._setStatus(`Unstake submitted: ${result.hash}`);
      showToast(
        `Unstake of ${formatTokenAmount(amount, 'LP')} initiated (cooldown applies)`,
        { type: 'success' }
      );
      this._elements.unstakeAmount.value = '';
      await this.refresh();
    });
  }

  async _runAction(label, fn) {
    this.state.busy = true;
    this._renderBusyState();
    this._setStatus(`${label}…`);

    try {
      await fn();
    } catch (err) {
      this._setStatus('');
      this._showError(err);
    } finally {
      this.state.busy = false;
      this._renderBusyState();
    }
  }

  async _ensureConnected() {
    if (this.state.connected && this.state.address) {
      return;
    }

    const connected = await this.wallet.isConnected();
    if (!connected) {
      await this.wallet.connect();
    }
    const address = await this.wallet.getPublicKey();
    this.state.connected = true;
    this.state.address = address;
  }

  /**
   * Sign the transaction via Freighter and submit it through the Stellar SDK.
   * @param {string} xdr - Unsigned transaction XDR.
   * @returns {Promise<{hash: string, status: string}>}
   */
  async _signAndSubmit(xdr) {
    this._setStatus('Waiting for Freighter signature…');

    let signedXdr;
    try {
      signedXdr = await this.wallet.signTransaction(xdr, {
        network: this.network,
        address: this.state.address,
      });
    } catch (err) {
      const message = err?.message || 'Freighter signing was rejected or failed.';
      throw new Error(`Signing failed: ${message}`);
    }

    if (!signedXdr) {
      throw new Error('Signing failed: no signed transaction returned by Freighter.');
    }

    this._setStatus('Submitting transaction to Stellar network…');

    const result = await this.stakingService.submitTransaction(signedXdr, {
      network: this.network,
    });

    if (!result || !result.hash) {
      throw new Error('Submission failed: no transaction hash returned.');
    }

    this._setStatus(`Transaction confirmed: ${result.hash}`);
    return result;
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  _formatDuration(totalSeconds) {
    const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);

    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    if (!parts.length) parts.push(`${seconds}s`);
    return parts.join(' ');
  }
}

export default StellarStakingScreen;